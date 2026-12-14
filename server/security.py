import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import NamedTuple
from uuid import UUID

from fastapi import Depends, HTTPException, Request, status
from pwdlib import PasswordHash
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from server.config import settings
from server.database import get_db
from server.models import AuthSession, User


SESSION_COOKIE = "magic_dove_session"
CSRF_COOKIE = "magic_dove_csrf"
PASSWORD_HASHER = PasswordHash.recommended()


def username_key(value: str) -> str:
    return value.strip().casefold()


def digest_token(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


class AuthContext(NamedTuple):
    user: User
    session: AuthSession


async def issue_session(response, user: User, db: AsyncSession) -> str:
    token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(days=settings.session_days)
    db.add(
        AuthSession(
            user_id=user.id,
            token_digest=digest_token(token),
            csrf_digest=digest_token(csrf_token),
            expires_at=expires_at,
        )
    )
    await db.commit()
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=settings.session_days * 24 * 60 * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
    )
    response.set_cookie(
        CSRF_COOKIE,
        csrf_token,
        max_age=settings.session_days * 24 * 60 * 60,
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
    )
    return csrf_token


async def get_auth_context(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> AuthContext:
    raw_token = request.cookies.get(SESSION_COOKIE)
    if not raw_token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Silakan masuk terlebih dahulu.")
    auth_session = await db.scalar(
        select(AuthSession).where(
            AuthSession.token_digest == digest_token(raw_token),
            AuthSession.expires_at > datetime.now(timezone.utc),
        )
    )
    if auth_session is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sesi tidak valid atau sudah berakhir.")
    user = await db.get(User, auth_session.user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Akun tidak tersedia.")
    return AuthContext(user, auth_session)


async def get_current_user(context: AuthContext = Depends(get_auth_context)) -> User:
    return context.user


async def get_csrf_user(
    request: Request,
    context: AuthContext = Depends(get_auth_context),
) -> User:
    csrf_cookie = request.cookies.get(CSRF_COOKIE, "")
    csrf_header = request.headers.get("X-CSRF-Token", "")
    if (
        not csrf_cookie
        or not secrets.compare_digest(csrf_cookie, csrf_header)
        or not secrets.compare_digest(digest_token(csrf_cookie), context.session.csrf_digest)
    ):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Token CSRF tidak valid.")
    return context.user


def public_user(user: User) -> dict:
    return {
        "id": str(user.id),
        "username": user.username,
        "display_name": user.display_name,
        "about": user.about,
        "avatar_url": f"/api/users/{user.id}/avatar" if user.avatar_path else None,
        "presence": user.presence,
        "last_seen_at": user.last_seen_at.isoformat(),
    }


def require_uuid(value: str) -> UUID:
    try:
        return UUID(value)
    except ValueError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "ID tidak valid.") from error
