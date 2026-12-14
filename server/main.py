import logging
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import UUID, uuid4

from anyio import CancelScope
from fastapi import (
    Depends,
    FastAPI,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from server.config import settings
from server.database import SessionFactory, engine, get_db
from server.models import (
    Attachment,
    AuthSession,
    Base,
    BlockedUser,
    Call,
    Chat,
    ChatMember,
    Contact,
    Message,
    MessageReaction,
    MessageReceipt,
    Notification,
    Status,
    StatusView,
    User,
    utc_now,
)
from server.realtime import manager
from server.schemas import (
    ChatPreferencesBody,
    GroupMemberBody,
    GroupBody,
    GroupRoleBody,
    LoginBody,
    MessageBody,
    MessageEditBody,
    PreferencesBody,
    ProfileBody,
    ReactionBody,
    RegisterBody,
    StatusBody,
)
from server.security import (
    CSRF_COOKIE,
    SESSION_COOKIE,
    PASSWORD_HASHER,
    AuthContext,
    digest_token,
    get_auth_context,
    get_current_user,
    get_csrf_user,
    issue_session,
    public_user,
    username_key,
)


logger = logging.getLogger("magic_dove")
PROJECT_ROOT = Path(__file__).resolve().parent.parent
ALLOWED_UPLOADS = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".weba": "audio/webm",
    ".ogg": "audio/ogg",
    ".pdf": "application/pdf",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}


@asynccontextmanager
async def lifespan(_: FastAPI):
    if engine is None or SessionFactory is None:
        raise RuntimeError("Atur MAGIC_DOVE_DATABASE_URL di file .env sebelum menjalankan server.")
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    yield
    await engine.dispose()


app = FastAPI(title="Magic Dove API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(settings.origin_set),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=sorted(settings.host_set))


@app.middleware("http")
async def enforce_request_origin(request: Request, call_next):
    origin = request.headers.get("origin")
    if request.method in {"POST", "PUT", "PATCH", "DELETE"} and origin:
        if origin.rstrip("/") not in settings.origin_set:
            return Response("Origin tidak diizinkan.", status_code=status.HTTP_403_FORBIDDEN)
    return await call_next(request)


def ensure_csrf(request: Request, context: AuthContext) -> None:
    raw_cookie = request.cookies.get(CSRF_COOKIE, "")
    raw_header = request.headers.get("X-CSRF-Token", "")
    if (
        not raw_cookie
        or not secrets.compare_digest(raw_cookie, raw_header)
        or not secrets.compare_digest(digest_token(raw_cookie), context.session.csrf_digest)
    ):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Token CSRF tidak valid.")


async def require_chat_member(db: AsyncSession, chat_id: UUID, user_id: UUID) -> Chat:
    chat = await db.scalar(
        select(Chat)
        .join(ChatMember, ChatMember.chat_id == Chat.id)
        .where(Chat.id == chat_id, ChatMember.user_id == user_id)
    )
    if chat is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Percakapan tidak ditemukan.")
    return chat


async def require_chat_admin(db: AsyncSession, chat_id: UUID, user_id: UUID) -> Chat:
    chat = await require_chat_member(db, chat_id, user_id)
    member = await db.get(ChatMember, (chat_id, user_id))
    if chat.chat_type != "group" or member is None or member.role != "admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Hanya admin grup yang dapat melakukan tindakan ini.")
    return chat


async def chat_member_ids(db: AsyncSession, chat_id: UUID) -> set[UUID]:
    result = await db.scalars(select(ChatMember.user_id).where(ChatMember.chat_id == chat_id))
    return set(result.all())


async def blocked_between(db: AsyncSession, left_id: UUID, right_id: UUID) -> bool:
    found = await db.scalar(
        select(BlockedUser.id).where(
            or_(
                and_(BlockedUser.owner_id == left_id, BlockedUser.blocked_id == right_id),
                and_(BlockedUser.owner_id == right_id, BlockedUser.blocked_id == left_id),
            )
        ).limit(1)
    )
    return found is not None


async def can_view_status(db: AsyncSession, record: Status, viewer_id: UUID) -> bool:
    if record.expires_at <= utc_now():
        return False
    if record.user_id == viewer_id:
        return True
    if await blocked_between(db, record.user_id, viewer_id):
        return False
    owner = await db.get(User, record.user_id)
    if owner is None:
        return False
    visibility = (owner.preferences or {}).get("privacy", {}).get("status", "contacts")
    if visibility == "everyone":
        return True
    if visibility != "contacts":
        return False
    return await db.scalar(
        select(Contact.id).where(Contact.owner_id == record.user_id, Contact.contact_id == viewer_id)
    ) is not None


async def serialize_attachment(attachment: Attachment) -> dict:
    return {
        "id": str(attachment.id),
        "name": attachment.original_name,
        "content_type": attachment.content_type,
        "size_bytes": attachment.size_bytes,
        "url": f"/api/attachments/{attachment.id}",
    }


async def serialize_message(db: AsyncSession, message: Message, viewer_id: UUID) -> dict:
    sender = await db.get(User, message.sender_id)
    attachments = await db.scalars(select(Attachment).where(Attachment.message_id == message.id))
    reactions = await db.scalars(
        select(MessageReaction.emoji, MessageReaction.user_id)
        .where(MessageReaction.message_id == message.id)
    )
    receipts = await db.scalars(
        select(MessageReceipt).where(MessageReceipt.message_id == message.id)
    )
    return {
        "id": str(message.id),
        "chat_id": str(message.chat_id),
        "sender": public_user(sender) if sender else None,
        "content": "" if message.deleted_at else message.content,
        "reply_to_id": str(message.reply_to_id) if message.reply_to_id else None,
        "forwarded_from_id": str(message.forwarded_from_id) if message.forwarded_from_id else None,
        "is_pinned": message.is_pinned,
        "edited_at": message.edited_at.isoformat() if message.edited_at else None,
        "deleted_at": message.deleted_at.isoformat() if message.deleted_at else None,
        "created_at": message.created_at.isoformat(),
        "mine": message.sender_id == viewer_id,
        "attachments": [await serialize_attachment(item) for item in attachments],
        "reactions": [{"emoji": emoji, "user_id": str(user_id)} for emoji, user_id in reactions],
        "receipts": [
            {
                "user_id": str(receipt.user_id),
                "delivered_at": receipt.delivered_at.isoformat() if receipt.delivered_at else None,
                "read_at": receipt.read_at.isoformat() if receipt.read_at else None,
            }
            for receipt in receipts
        ],
    }


async def serialize_chat(db: AsyncSession, chat: Chat, user_id: UUID, member: ChatMember) -> dict:
    member_rows = await db.execute(
        select(ChatMember, User)
        .join(User, ChatMember.user_id == User.id)
        .where(ChatMember.chat_id == chat.id)
    )
    memberships = list(member_rows)
    users = [user for _, user in memberships]
    other_user = next((user for user in users if user.id != user_id), None)
    latest = await db.scalar(
        select(Message).where(Message.chat_id == chat.id).order_by(Message.created_at.desc()).limit(1)
    )
    unread_count = await db.scalar(
        select(func.count(MessageReceipt.id))
        .join(Message, MessageReceipt.message_id == Message.id)
        .where(
            Message.chat_id == chat.id,
            MessageReceipt.user_id == user_id,
            MessageReceipt.read_at.is_(None),
        )
    )
    title = chat.title if chat.chat_type == "group" else (other_user.display_name if other_user else "Percakapan")
    return {
        "id": str(chat.id),
        "type": chat.chat_type,
        "title": title,
        "description": chat.description,
        "avatar_url": f"/api/chats/{chat.id}/avatar" if chat.avatar_path else (public_user(other_user)["avatar_url"] if other_user else None),
        "members": [public_user(user) for user in users],
        "member_roles": {str(user.id): membership.role for membership, user in memberships},
        "role": member.role,
        "unread_count": unread_count or 0,
        "is_pinned": member.is_pinned,
        "is_archived": member.is_archived,
        "updated_at": chat.updated_at.isoformat(),
        "last_message": await serialize_message(db, latest, user_id) if latest else None,
    }


async def create_direct_chat(db: AsyncSession, owner: User, target: User) -> Chat:
    if owner.id == target.id:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Kamu tidak dapat memulai chat dengan akun sendiri.")
    if await blocked_between(db, owner.id, target.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Chat tidak tersedia karena pengaturan blokir.")
    direct_key = ":".join(sorted((str(owner.id), str(target.id))))
    chat = await db.scalar(select(Chat).where(Chat.direct_key == direct_key))
    if chat is None:
        chat = Chat(chat_type="direct", title="", created_by=owner.id, direct_key=direct_key)
        db.add(chat)
        await db.flush()
        db.add_all(
            [
                ChatMember(chat_id=chat.id, user_id=owner.id, role="member"),
                ChatMember(chat_id=chat.id, user_id=target.id, role="member"),
            ]
        )
    for user_id, contact_id in ((owner.id, target.id), (target.id, owner.id)):
        existing_contact = await db.scalar(
            select(Contact.id).where(Contact.owner_id == user_id, Contact.contact_id == contact_id)
        )
        if existing_contact is None:
            db.add(Contact(owner_id=user_id, contact_id=contact_id))
    await db.commit()
    await db.refresh(chat)
    return chat


async def push_chat_event(db: AsyncSession, chat_id: UUID, event: dict, exclude_user_id: UUID | None = None) -> None:
    await manager.broadcast(await chat_member_ids(db, chat_id), event, exclude_user_id)


@app.get("/api/health")
async def health():
    if SessionFactory is None:
        return {"status": "needs_configuration", "database": False}
    try:
        async with SessionFactory() as db:
            await db.execute(select(1))
    except Exception as error:
        logger.exception("Database health check failed.")
        return Response(
            content='{"status":"database_unavailable"}',
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            media_type="application/json",
        )
    return {"status": "ok", "database": True}


@app.post("/api/auth/register", status_code=status.HTTP_201_CREATED)
async def register(body: RegisterBody, response: Response, db: AsyncSession = Depends(get_db)):
    key = username_key(body.username)
    existing = await db.scalar(select(User.id).where(User.username_key == key))
    if existing is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Username ini sudah digunakan.")
    password_hash = await run_in_threadpool(PASSWORD_HASHER.hash, body.password)
    user = User(
        username=body.username,
        username_key=key,
        display_name=body.display_name or body.username,
        password_hash=password_hash,
    )
    db.add(user)
    try:
        await db.flush()
        csrf_token = await issue_session(response, user, db)
    except IntegrityError as error:
        await db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Username ini sudah digunakan.") from error
    return {"user": public_user(user), "csrf_token": csrf_token}


@app.post("/api/auth/login")
async def login(body: LoginBody, response: Response, db: AsyncSession = Depends(get_db)):
    user = await db.scalar(select(User).where(User.username_key == username_key(body.username)))
    valid = user is not None and await run_in_threadpool(PASSWORD_HASHER.verify, body.password, user.password_hash)
    if not valid or user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Username atau sandi tidak cocok.")
    csrf_token = await issue_session(response, user, db)
    return {"user": public_user(user), "csrf_token": csrf_token}


@app.post("/api/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    request: Request,
    response: Response,
    context: AuthContext = Depends(get_auth_context),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    await db.delete(context.session)
    if not await manager.online(context.user.id):
        context.user.presence = "offline"
        context.user.last_seen_at = utc_now()
    await db.commit()
    response.delete_cookie(
        SESSION_COOKIE,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite=settings.cookie_samesite,
    )
    response.delete_cookie(
        CSRF_COOKIE,
        path="/",
        secure=settings.cookie_secure,
        httponly=False,
        samesite=settings.cookie_samesite,
    )


@app.get("/api/me")
async def get_me(user: User = Depends(get_current_user)):
    return {"user": public_user(user), "preferences": user.preferences}


@app.patch("/api/me")
async def update_profile(
    body: ProfileBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    key = username_key(body.username)
    duplicate = await db.scalar(select(User.id).where(User.username_key == key, User.id != user.id))
    if duplicate is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Username ini sudah digunakan.")
    user.username = body.username.strip()
    user.username_key = key
    user.display_name = body.display_name.strip()
    user.about = body.about.strip()
    await db.commit()
    return {"user": public_user(user)}


@app.post("/api/me/avatar")
async def upload_avatar(
    request: Request,
    file: UploadFile = File(...),
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    original_name = Path(file.filename or "avatar").name[:255]
    extension = Path(original_name).suffix.lower()
    expected_type = ALLOWED_UPLOADS.get(extension)
    if extension not in {".png", ".jpg", ".jpeg", ".webp"} or file.content_type != expected_type:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Foto profil harus PNG, JPEG, atau WebP.")
    content = await file.read(4_000_001)
    await file.close()
    if len(content) > 4_000_000 or not valid_file_signature(extension, content[:16]):
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Foto profil tidak valid atau melebihi 4 MB.")
    storage_name = f"{uuid4().hex}{extension}"
    destination = settings.upload_dir / storage_name
    try:
        destination.write_bytes(content)
    except OSError as error:
        logger.exception("Unable to persist profile image.")
        raise HTTPException(status.HTTP_507_INSUFFICIENT_STORAGE, "Foto profil tidak dapat disimpan.") from error
    previous_path = user.avatar_path
    user.avatar_path = storage_name
    await db.commit()
    if previous_path:
        (settings.upload_dir / Path(previous_path).name).unlink(missing_ok=True)
    return {"user": public_user(user)}


@app.get("/api/users/{user_id}/avatar")
async def get_avatar(
    user_id: UUID,
    viewer: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    target = await db.get(User, user_id)
    if target is None or not target.avatar_path:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Foto profil tidak ditemukan.")
    visibility = (target.preferences or {}).get("privacy", {}).get("profile_photo", "everyone")
    is_contact = await db.scalar(
        select(Contact.id).where(Contact.owner_id == target.id, Contact.contact_id == viewer.id)
    ) is not None
    if target.id != viewer.id and visibility == "nobody":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Foto profil tidak ditemukan.")
    if target.id != viewer.id and visibility == "contacts" and not is_contact:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Foto profil tidak ditemukan.")
    path = settings.upload_dir / Path(target.avatar_path).name
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Foto profil tidak ditemukan.")
    return FileResponse(path, headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"})


@app.patch("/api/me/preferences")
async def update_preferences(
    body: PreferencesBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    preferences = dict(user.preferences or {})
    updates = body.model_dump(exclude_none=True)
    privacy_updates = updates.pop("privacy", {})
    notifications_updates = updates.pop("notifications", {})
    allowed_privacy = {
        "last_seen": {"everyone", "contacts", "nobody"},
        "profile_photo": {"everyone", "contacts", "nobody"},
        "about": {"everyone", "contacts", "nobody"},
        "status": {"everyone", "contacts", "nobody"},
        "group_add": {"everyone", "contacts"},
        "read_receipts": {True, False},
    }
    privacy = dict(preferences.get("privacy", {}))
    for key, value in privacy_updates.items():
        if key not in allowed_privacy or value not in allowed_privacy[key]:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Nilai privasi {key} tidak valid.")
        privacy[key] = value
    notifications = dict(preferences.get("notifications", {}))
    for key, value in notifications_updates.items():
        if key not in {"messages", "groups", "calls", "sound", "previews", "enabled"}:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Pengaturan notifikasi {key} tidak dikenal.")
        notifications[key] = value
    preferences.update(updates)
    if privacy_updates:
        preferences["privacy"] = privacy
    if notifications_updates:
        preferences["notifications"] = notifications
    user.preferences = preferences
    await db.commit()
    return {"preferences": preferences}


@app.get("/api/users/search")
async def search_users(
    q: str = Query(min_length=1, max_length=80),
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    term = q.strip().lstrip("@").casefold()
    if not term:
        return {"users": []}
    blocked_ids = select(BlockedUser.blocked_id).where(BlockedUser.owner_id == user.id)
    blocked_by_ids = select(BlockedUser.owner_id).where(BlockedUser.blocked_id == user.id)
    matches = await db.scalars(
        select(User)
        .where(
            User.id != user.id,
            User.id.not_in(blocked_ids),
            User.id.not_in(blocked_by_ids),
            or_(User.username_key.contains(term), User.display_name.ilike(f"%{term}%")),
        )
        .order_by(User.display_name, User.username)
        .limit(30)
    )
    return {"users": [public_user(match) for match in matches]}


@app.get("/api/contacts")
async def list_contacts(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    contacts = await db.scalars(
        select(User)
        .join(Contact, Contact.contact_id == User.id)
        .where(Contact.owner_id == user.id)
        .order_by(User.display_name)
    )
    return {"contacts": [public_user(contact) for contact in contacts]}


@app.post("/api/contacts/{contact_id}", status_code=status.HTTP_201_CREATED)
async def add_contact(
    contact_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    target = await db.get(User, contact_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pengguna tidak ditemukan.")
    chat = await create_direct_chat(db, user, target)
    return {"chat": await serialize_chat(db, chat, user.id, await db.get(ChatMember, (chat.id, user.id)))}


@app.delete("/api/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_contact(
    contact_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    await db.execute(delete(Contact).where(Contact.owner_id == user.id, Contact.contact_id == contact_id))
    await db.commit()


@app.post("/api/users/{target_id}/block", status_code=status.HTTP_204_NO_CONTENT)
async def block_user(
    target_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    if target_id == user.id or await db.get(User, target_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pengguna tidak ditemukan.")
    existing = await db.scalar(
        select(BlockedUser.id).where(BlockedUser.owner_id == user.id, BlockedUser.blocked_id == target_id)
    )
    if existing is None:
        db.add(BlockedUser(owner_id=user.id, blocked_id=target_id))
        await db.commit()


@app.delete("/api/users/{target_id}/block", status_code=status.HTTP_204_NO_CONTENT)
async def unblock_user(
    target_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    await db.execute(delete(BlockedUser).where(BlockedUser.owner_id == user.id, BlockedUser.blocked_id == target_id))
    await db.commit()


@app.get("/api/users/blocked")
async def list_blocked_users(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    blocked = await db.scalars(
        select(User)
        .join(BlockedUser, BlockedUser.blocked_id == User.id)
        .where(BlockedUser.owner_id == user.id)
        .order_by(User.display_name)
    )
    return {"users": [public_user(item) for item in blocked]}


@app.get("/api/chats")
async def list_chats(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    rows = await db.execute(
        select(Chat, ChatMember)
        .join(ChatMember, ChatMember.chat_id == Chat.id)
        .where(ChatMember.user_id == user.id)
        .order_by(Chat.updated_at.desc())
    )
    return {"chats": [await serialize_chat(db, chat, user.id, member) for chat, member in rows]}


@app.post("/api/chats", status_code=status.HTTP_201_CREATED)
async def create_group(
    body: GroupBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    member_ids = set(body.member_ids) | {user.id}
    if len(member_ids) > 101:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Grup maksimal memiliki 100 anggota selain admin.")
    members = await db.scalars(select(User).where(User.id.in_(member_ids)))
    found_members = list(members.all())
    if len(found_members) != len(member_ids):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Satu atau beberapa anggota tidak ditemukan.")
    for member in found_members:
        if member.id != user.id and await blocked_between(db, user.id, member.id):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Anggota grup tidak tersedia karena pengaturan blokir.")
    chat = Chat(chat_type="group", title=body.title.strip(), description=body.description.strip(), created_by=user.id)
    db.add(chat)
    await db.flush()
    db.add_all(
        ChatMember(chat_id=chat.id, user_id=member.id, role="admin" if member.id == user.id else "member")
        for member in found_members
    )
    await db.commit()
    await db.refresh(chat)
    return {"chat": await serialize_chat(db, chat, user.id, await db.get(ChatMember, (chat.id, user.id)))}


@app.patch("/api/chats/{chat_id}")
async def update_group(
    chat_id: UUID,
    body: GroupBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    chat = await require_chat_admin(db, chat_id, user.id)
    chat.title = body.title.strip()
    chat.description = body.description.strip()
    await db.commit()
    return {"chat": await serialize_chat(db, chat, user.id, await db.get(ChatMember, (chat.id, user.id)))}


@app.post("/api/chats/{chat_id}/members", status_code=status.HTTP_201_CREATED)
async def add_group_member(
    chat_id: UUID,
    body: GroupMemberBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    chat = await require_chat_admin(db, chat_id, user.id)
    member_id = body.user_id
    target = await db.get(User, member_id)
    if target is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pengguna tidak ditemukan.")
    if await blocked_between(db, user.id, target.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Anggota tidak tersedia karena pengaturan blokir.")
    if await db.get(ChatMember, (chat.id, target.id)) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Pengguna sudah menjadi anggota grup.")
    db.add(ChatMember(chat_id=chat.id, user_id=target.id, role="member"))
    await db.commit()
    await push_chat_event(db, chat.id, {"type": "member.added", "chat_id": str(chat.id), "user": public_user(target)})
    return {"user": public_user(target)}


@app.patch("/api/chats/{chat_id}/members/{member_id}")
async def update_group_role(
    chat_id: UUID,
    member_id: UUID,
    body: GroupRoleBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    chat = await require_chat_admin(db, chat_id, user.id)
    member = await db.get(ChatMember, (chat.id, member_id))
    if member is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Anggota tidak ditemukan.")
    member.role = body.role
    await db.commit()
    await push_chat_event(
        db,
        chat.id,
        {"type": "member.role", "chat_id": str(chat.id), "user_id": str(member_id), "role": body.role},
    )
    return {"user_id": str(member_id), "role": body.role}


@app.patch("/api/chats/{chat_id}/membership")
async def update_membership_preferences(
    chat_id: UUID,
    body: ChatPreferencesBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    await require_chat_member(db, chat_id, user.id)
    member = await db.get(ChatMember, (chat_id, user.id))
    if body.is_pinned is not None:
        member.is_pinned = body.is_pinned
    if body.is_archived is not None:
        member.is_archived = body.is_archived
    await db.commit()
    return {"is_pinned": member.is_pinned, "is_archived": member.is_archived}


@app.delete("/api/chats/{chat_id}/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_group_member(
    chat_id: UUID,
    member_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    chat = await require_chat_member(db, chat_id, user.id)
    if member_id != user.id:
        await require_chat_admin(db, chat_id, user.id)
    membership = await db.get(ChatMember, (chat.id, member_id))
    if membership is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Anggota tidak ditemukan.")
    if membership.role == "admin":
        admins = await db.scalars(
            select(ChatMember.user_id).where(ChatMember.chat_id == chat.id, ChatMember.role == "admin")
        )
        if len(list(admins.all())) <= 1:
            raise HTTPException(status.HTTP_409_CONFLICT, "Tetapkan admin lain sebelum keluar dari grup.")
    await db.delete(membership)
    await db.commit()
    await push_chat_event(
        db,
        chat.id,
        {"type": "member.removed", "chat_id": str(chat.id), "user_id": str(member_id)},
    )


@app.get("/api/chats/{chat_id}/messages")
async def list_messages(
    chat_id: UUID,
    limit: int = Query(default=50, ge=1, le=100),
    before: datetime | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await require_chat_member(db, chat_id, user.id)
    query = select(Message).where(Message.chat_id == chat_id)
    if before:
        query = query.where(Message.created_at < before)
    messages = await db.scalars(query.order_by(Message.created_at.desc()).limit(limit))
    ordered = list(reversed(messages.all()))
    return {"messages": [await serialize_message(db, message, user.id) for message in ordered]}


@app.post("/api/chats/{chat_id}/messages", status_code=status.HTTP_201_CREATED)
async def send_message(
    chat_id: UUID,
    body: MessageBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    chat = await require_chat_member(db, chat_id, user.id)
    if not body.content and not body.attachment_ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Pesan atau lampiran harus diisi.")
    member_ids = await chat_member_ids(db, chat.id)
    if chat.chat_type == "direct":
        target_id = next((member_id for member_id in member_ids if member_id != user.id), None)
        if target_id and await blocked_between(db, user.id, target_id):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Pesan tidak dapat dikirim karena pengaturan blokir.")
    reply_to = None
    if body.reply_to_id:
        reply_to = await db.get(Message, body.reply_to_id)
        if reply_to is None or reply_to.chat_id != chat.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Pesan balasan tidak ditemukan.")
    forwarded = None
    if body.forwarded_from_id:
        forwarded = await db.get(Message, body.forwarded_from_id)
        if forwarded is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Pesan sumber tidak ditemukan.")
        await require_chat_member(db, forwarded.chat_id, user.id)
    attachments = []
    if body.attachment_ids:
        result = await db.scalars(
            select(Attachment).where(
                Attachment.id.in_(body.attachment_ids),
                Attachment.owner_id == user.id,
                Attachment.message_id.is_(None),
            )
        )
        attachments = list(result.all())
        if len(attachments) != len(set(body.attachment_ids)):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Lampiran tidak ditemukan atau sudah digunakan.")
    message = Message(
        chat_id=chat.id,
        sender_id=user.id,
        content=body.content,
        reply_to_id=reply_to.id if reply_to else None,
        forwarded_from_id=forwarded.id if forwarded else None,
    )
    db.add(message)
    chat.updated_at = utc_now()
    await db.flush()
    for attachment in attachments:
        attachment.message_id = message.id
    for recipient_id in member_ids - {user.id}:
        db.add(MessageReceipt(message_id=message.id, user_id=recipient_id))
        db.add(
            Notification(
                user_id=recipient_id,
                kind="message",
                payload={"chat_id": str(chat.id), "message_id": str(message.id), "sender": user.display_name},
            )
        )
    await db.commit()
    serialized = await serialize_message(db, message, user.id)
    await push_chat_event(
        db,
        chat.id,
        {"type": "message.new", "chat_id": str(chat.id), "message": serialized},
    )
    return {"message": serialized}


@app.patch("/api/messages/{message_id}")
async def edit_message(
    message_id: UUID,
    body: MessageEditBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    message = await db.get(Message, message_id)
    if message is None or message.deleted_at is not None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pesan tidak ditemukan.")
    await require_chat_member(db, message.chat_id, user.id)
    if message.sender_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Kamu hanya dapat mengedit pesan sendiri.")
    if utc_now() - message.created_at > timedelta(minutes=15):
        raise HTTPException(status.HTTP_409_CONFLICT, "Pesan hanya dapat diedit selama 15 menit.")
    message.content = body.content
    message.edited_at = utc_now()
    await db.commit()
    serialized = await serialize_message(db, message, user.id)
    await push_chat_event(db, message.chat_id, {"type": "message.updated", "message": serialized})
    return {"message": serialized}


@app.delete("/api/messages/{message_id}")
async def delete_message(
    message_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    message = await db.get(Message, message_id)
    if message is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pesan tidak ditemukan.")
    chat = await require_chat_member(db, message.chat_id, user.id)
    member = await db.get(ChatMember, (chat.id, user.id))
    if message.sender_id != user.id and (chat.chat_type != "group" or member.role != "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Kamu tidak dapat menghapus pesan ini.")
    message.deleted_at = utc_now()
    message.content = ""
    await db.commit()
    await push_chat_event(
        db,
        chat.id,
        {"type": "message.deleted", "chat_id": str(chat.id), "message_id": str(message.id)},
    )
    return {"ok": True}


@app.patch("/api/messages/{message_id}/pin")
async def pin_message(
    message_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    message = await db.get(Message, message_id)
    if message is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pesan tidak ditemukan.")
    chat = await require_chat_member(db, message.chat_id, user.id)
    message.is_pinned = not message.is_pinned
    await db.commit()
    await push_chat_event(
        db,
        chat.id,
        {"type": "message.pin", "chat_id": str(chat.id), "message_id": str(message.id), "is_pinned": message.is_pinned},
    )
    return {"is_pinned": message.is_pinned}


@app.post("/api/messages/{message_id}/reactions", status_code=status.HTTP_201_CREATED)
async def add_reaction(
    message_id: UUID,
    body: ReactionBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    message = await db.get(Message, message_id)
    if message is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pesan tidak ditemukan.")
    await require_chat_member(db, message.chat_id, user.id)
    if not body.emoji.strip():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Reaksi emoji tidak valid.")
    existing = await db.scalar(
        select(MessageReaction).where(
            MessageReaction.message_id == message.id,
            MessageReaction.user_id == user.id,
            MessageReaction.emoji == body.emoji,
        )
    )
    if existing is None:
        db.add(MessageReaction(message_id=message.id, user_id=user.id, emoji=body.emoji))
        await db.commit()
    await push_chat_event(
        db,
        message.chat_id,
        {"type": "message.reaction", "chat_id": str(message.chat_id), "message_id": str(message.id)},
    )
    return {"ok": True}


@app.delete("/api/messages/{message_id}/reactions")
async def remove_reaction(
    message_id: UUID,
    request: Request,
    emoji: str = Query(min_length=1, max_length=16),
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    message = await db.get(Message, message_id)
    if message is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pesan tidak ditemukan.")
    await require_chat_member(db, message.chat_id, user.id)
    await db.execute(
        delete(MessageReaction).where(
            MessageReaction.message_id == message.id,
            MessageReaction.user_id == user.id,
            MessageReaction.emoji == emoji,
        )
    )
    await db.commit()
    await push_chat_event(
        db,
        message.chat_id,
        {"type": "message.reaction", "chat_id": str(message.chat_id), "message_id": str(message.id)},
    )
    return {"ok": True}


@app.post("/api/chats/{chat_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_chat_read(
    chat_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    await require_chat_member(db, chat_id, user.id)
    now = utc_now()
    await db.execute(
        update(MessageReceipt)
        .where(
            MessageReceipt.user_id == user.id,
            MessageReceipt.read_at.is_(None),
            MessageReceipt.message_id.in_(select(Message.id).where(Message.chat_id == chat_id)),
        )
        .values(read_at=now, delivered_at=now)
    )
    await db.commit()
    await push_chat_event(
        db,
        chat_id,
        {"type": "messages.read", "chat_id": str(chat_id), "user_id": str(user.id), "read_at": now.isoformat()},
        exclude_user_id=user.id,
    )


@app.post("/api/uploads", status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    request: Request,
    file: UploadFile = File(...),
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    original_name = Path(file.filename or "lampiran").name[:255]
    extension = Path(original_name).suffix.lower()
    content_type = ALLOWED_UPLOADS.get(extension)
    if content_type is None or file.content_type != content_type:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Jenis file tidak didukung atau MIME tidak cocok.")
    storage_name = f"{uuid4().hex}{extension}"
    destination = settings.upload_dir / storage_name
    total = 0
    head = bytearray()
    try:
        with destination.open("wb") as output:
            while chunk := await file.read(64 * 1024):
                total += len(chunk)
                if total > settings.max_upload_bytes:
                    raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Ukuran file melebihi batas.")
                if len(head) < 16:
                    head.extend(chunk[: 16 - len(head)])
                output.write(chunk)
        if total == 0 or not valid_file_signature(extension, bytes(head)):
            raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Isi file tidak sesuai dengan jenisnya.")
        attachment = Attachment(
            owner_id=user.id,
            original_name=original_name,
            storage_name=storage_name,
            content_type=content_type,
            size_bytes=total,
        )
        db.add(attachment)
        await db.commit()
        return {"attachment": await serialize_attachment(attachment)}
    except HTTPException:
        destination.unlink(missing_ok=True)
        raise
    except OSError as error:
        destination.unlink(missing_ok=True)
        logger.exception("Unable to persist uploaded file.")
        raise HTTPException(status.HTTP_507_INSUFFICIENT_STORAGE, "File tidak dapat disimpan.") from error
    finally:
        await file.close()


def valid_file_signature(extension: str, data: bytes) -> bool:
    signatures = {
        ".png": data.startswith(b"\x89PNG\r\n\x1a\n"),
        ".jpg": data.startswith(b"\xff\xd8\xff"),
        ".jpeg": data.startswith(b"\xff\xd8\xff"),
        ".gif": data.startswith((b"GIF87a", b"GIF89a")),
        ".webp": len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP",
        ".mp4": len(data) >= 8 and data[4:8] == b"ftyp",
        ".webm": data.startswith(b"\x1aE\xdf\xa3"),
        ".weba": data.startswith(b"\x1aE\xdf\xa3"),
        ".ogg": data.startswith(b"OggS"),
        ".pdf": data.startswith(b"%PDF-"),
        ".docx": data.startswith(b"PK\x03\x04"),
        ".xlsx": data.startswith(b"PK\x03\x04"),
        ".txt": b"\x00" not in data,
        ".csv": b"\x00" not in data,
    }
    return signatures.get(extension, False)


@app.get("/api/attachments/{attachment_id}")
async def get_attachment(
    attachment_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    attachment = await db.get(Attachment, attachment_id)
    if attachment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lampiran tidak ditemukan.")
    authorized = attachment.owner_id == user.id
    if attachment.message_id:
        message = await db.get(Message, attachment.message_id)
        authorized = message is not None and await db.get(ChatMember, (message.chat_id, user.id)) is not None
    else:
        status_record = await db.scalar(
            select(Status).where(Status.attachment_id == attachment.id, Status.expires_at > utc_now())
        )
        if status_record is not None:
            authorized = await can_view_status(db, status_record, user.id)
    if not authorized:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lampiran tidak ditemukan.")
    path = settings.upload_dir / attachment.storage_name
    if not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File tidak ditemukan.")
    return FileResponse(path, media_type=attachment.content_type, filename=attachment.original_name)


@app.post("/api/statuses", status_code=status.HTTP_201_CREATED)
async def create_status(
    body: StatusBody,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    if not body.text and not body.attachment_id:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Status harus berisi teks atau media.")
    attachment = None
    if body.attachment_id:
        attachment = await db.scalar(
            select(Attachment).where(
                Attachment.id == body.attachment_id,
                Attachment.owner_id == user.id,
                Attachment.message_id.is_(None),
            )
        )
        if attachment is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Media status tidak ditemukan.")
    now = utc_now()
    status_record = Status(
        user_id=user.id,
        text=body.text,
        attachment_id=attachment.id if attachment else None,
        created_at=now,
        expires_at=now + timedelta(hours=24),
    )
    db.add(status_record)
    await db.commit()
    await db.refresh(status_record)
    return {"status": await serialize_status(db, status_record)}


async def serialize_status(db: AsyncSession, status_record: Status) -> dict:
    owner = await db.get(User, status_record.user_id)
    attachment = await db.get(Attachment, status_record.attachment_id) if status_record.attachment_id else None
    return {
        "id": str(status_record.id),
        "user": public_user(owner) if owner else None,
        "text": status_record.text,
        "attachment": await serialize_attachment(attachment) if attachment else None,
        "created_at": status_record.created_at.isoformat(),
        "expires_at": status_record.expires_at.isoformat(),
    }


@app.get("/api/statuses")
async def list_statuses(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    records = await db.scalars(
        select(Status)
        .where(Status.expires_at > utc_now())
        .order_by(Status.created_at.desc())
        .limit(500)
    )
    visible = [record for record in records if await can_view_status(db, record, user.id)]
    return {"statuses": [await serialize_status(db, item) for item in visible]}


@app.post("/api/statuses/{status_id}/views", status_code=status.HTTP_204_NO_CONTENT)
async def view_status(
    status_id: UUID,
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    record = await db.get(Status, status_id)
    if record is None or not await can_view_status(db, record, user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Status tidak ditemukan atau sudah kedaluwarsa.")
    if record.user_id != user.id:
        existing = await db.scalar(
            select(StatusView.id).where(StatusView.status_id == record.id, StatusView.viewer_id == user.id)
        )
        if existing is None:
            db.add(StatusView(status_id=record.id, viewer_id=user.id))
            await db.commit()


@app.get("/api/statuses/{status_id}/views")
async def list_status_views(
    status_id: UUID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    record = await db.get(Status, status_id)
    if record is None or record.user_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Status tidak ditemukan.")
    viewers = await db.scalars(
        select(User).join(StatusView, StatusView.viewer_id == User.id).where(StatusView.status_id == status_id)
    )
    return {"viewers": [public_user(viewer) for viewer in viewers]}


@app.get("/api/notifications")
async def list_notifications(user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    records = await db.scalars(
        select(Notification)
        .where(Notification.user_id == user.id)
        .order_by(Notification.created_at.desc())
        .limit(100)
    )
    return {
        "notifications": [
            {
                "id": str(item.id),
                "kind": item.kind,
                "payload": item.payload,
                "read_at": item.read_at.isoformat() if item.read_at else None,
                "created_at": item.created_at.isoformat(),
            }
            for item in records
        ]
    }


@app.post("/api/notifications/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_notifications_read(
    request: Request,
    context: AuthContext = Depends(get_auth_context),
    user: User = Depends(get_csrf_user),
    db: AsyncSession = Depends(get_db),
):
    ensure_csrf(request, context)
    await db.execute(
        update(Notification)
        .where(Notification.user_id == user.id, Notification.read_at.is_(None))
        .values(read_at=utc_now())
    )
    await db.commit()


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    origin = websocket.headers.get("origin")
    if origin and origin.rstrip("/") not in settings.origin_set:
        await websocket.close(code=4403)
        return
    if SessionFactory is None:
        await websocket.close(code=1011)
        return
    raw_token = websocket.cookies.get(SESSION_COOKIE)
    if not raw_token:
        await websocket.close(code=4401)
        return
    async with SessionFactory() as db:
        auth_session = await db.scalar(
            select(AuthSession).where(
                AuthSession.token_digest == digest_token(raw_token),
                AuthSession.expires_at > utc_now(),
            )
        )
        if auth_session is None:
            await websocket.close(code=4401)
            return
        user = await db.get(User, auth_session.user_id)
        if user is None:
            await websocket.close(code=4401)
            return
        user_id = user.id
        was_online = await manager.online(user_id)
        await manager.connect(user_id, websocket)
        user.presence = "online"
        await db.commit()
    if not was_online:
        await broadcast_presence(user_id, "online")
    try:
        while True:
            event = await websocket.receive_json()
            if not isinstance(event, dict):
                await websocket.send_json({"type": "error", "message": "Format event tidak valid."})
                continue
            event_type = event.get("type")
            if event_type == "ping":
                await websocket.send_json({"type": "pong"})
            elif event_type == "typing":
                await handle_typing_event(user_id, event, websocket)
            else:
                await websocket.send_json({"type": "error", "message": "Jenis event belum didukung."})
    except WebSocketDisconnect:
        pass
    finally:
        with CancelScope(shield=True):
            last_connection = await manager.disconnect(user_id, websocket)
            if last_connection:
                await set_offline(user_id)


async def handle_typing_event(user_id: UUID, event: dict, websocket: WebSocket) -> None:
    try:
        chat_id = UUID(str(event.get("chat_id", "")))
    except ValueError:
        await websocket.send_json({"type": "error", "message": "ID percakapan tidak valid."})
        return
    if SessionFactory is None:
        return
    async with SessionFactory() as db:
        chat = await db.scalar(
            select(Chat.id)
            .join(ChatMember, ChatMember.chat_id == Chat.id)
            .where(Chat.id == chat_id, ChatMember.user_id == user_id)
        )
        if chat is None:
            await websocket.send_json({"type": "error", "message": "Percakapan tidak ditemukan."})
            return
        await manager.broadcast(
            await chat_member_ids(db, chat_id),
            {"type": "typing", "chat_id": str(chat_id), "user_id": str(user_id)},
            exclude_user_id=user_id,
        )


async def set_offline(user_id: UUID) -> None:
    if SessionFactory is None:
        return
    async with SessionFactory() as db:
        user = await db.get(User, user_id)
        if user is None or await manager.online(user_id):
            return
        user.presence = "offline"
        user.last_seen_at = utc_now()
        await db.commit()
    await broadcast_presence(user_id, "offline")


async def broadcast_presence(user_id: UUID, presence: str) -> None:
    if SessionFactory is None:
        return
    async with SessionFactory() as db:
        user = await db.get(User, user_id)
        if user is None:
            return
        contacts = await db.scalars(select(Contact.owner_id).where(Contact.contact_id == user_id))
        recipients = set(contacts.all())
        await manager.broadcast(
            recipients,
            {"type": "presence", "user": public_user(user), "presence": presence},
        )


@app.get("/")
async def index():
    return FileResponse(PROJECT_ROOT / "index.html")


@app.get("/app.js")
async def frontend_js():
    return FileResponse(PROJECT_ROOT / "app.js", media_type="text/javascript")


@app.get("/styles.css")
async def frontend_css():
    return FileResponse(PROJECT_ROOT / "styles.css", media_type="text/css")
