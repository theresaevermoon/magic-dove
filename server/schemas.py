from uuid import UUID

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class RegisterBody(BaseModel):
    username: str = Field(min_length=3, max_length=24, pattern=r"^[A-Za-z0-9._-]+$")
    display_name: str = Field(default="", max_length=32)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("username")
    @classmethod
    def clean_username(cls, value: str) -> str:
        return value.strip()

    @field_validator("display_name")
    @classmethod
    def clean_display_name(cls, value: str) -> str:
        return value.strip()


class LoginBody(BaseModel):
    username: str = Field(min_length=3, max_length=24)
    password: str = Field(min_length=1, max_length=128)


class ProfileBody(BaseModel):
    display_name: str = Field(min_length=1, max_length=32)
    username: str = Field(min_length=3, max_length=24, pattern=r"^[A-Za-z0-9._-]+$")
    about: str = Field(default="", max_length=160)


class GroupBody(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=300)
    member_ids: list[UUID] = Field(default_factory=list, max_length=100)


class MessageBody(BaseModel):
    content: str = Field(default="", max_length=10_000)
    reply_to_id: UUID | None = None
    forwarded_from_id: UUID | None = None
    attachment_ids: list[UUID] = Field(default_factory=list, max_length=10)

    @field_validator("content")
    @classmethod
    def trim_content(cls, value: str) -> str:
        return value.strip()


class MessageEditBody(BaseModel):
    content: str = Field(min_length=1, max_length=10_000)

    @field_validator("content")
    @classmethod
    def trim_content(cls, value: str) -> str:
        return value.strip()


class ReactionBody(BaseModel):
    emoji: str = Field(min_length=1, max_length=16)


class GroupMemberBody(BaseModel):
    user_id: UUID


class GroupRoleBody(BaseModel):
    role: Literal["admin", "member"]


class ChatPreferencesBody(BaseModel):
    is_pinned: bool | None = None
    is_archived: bool | None = None


class PreferencesBody(BaseModel):
    theme: Literal["light", "dark", "system"] | None = None
    accent: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    language: Literal["id", "en"] | None = None
    text_size: Literal["small", "normal", "large"] | None = None
    wallpaper: Literal["mist", "garden", "sand", "night", "paper", "mint"] | None = None
    privacy: dict[str, str | bool] | None = None
    notifications: dict[str, bool] | None = None


class StatusBody(BaseModel):
    text: str = Field(default="", max_length=700)
    attachment_id: UUID | None = None

    @field_validator("text")
    @classmethod
    def trim_text(cls, value: str) -> str:
        return value.strip()


class UserSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    username: str
    display_name: str
    about: str
    avatar_url: str | None
    presence: str
    last_seen_at: str
