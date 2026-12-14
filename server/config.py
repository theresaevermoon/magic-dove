from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="MAGIC_DOVE_",
        env_file=".env",
        extra="ignore",
    )

    database_url: str = ""
    allowed_origins: str = "http://127.0.0.1:8000,http://localhost:8000"
    allowed_hosts: str = "localhost,127.0.0.1,testserver"
    cookie_secure: bool = False
    cookie_samesite: str = "lax"
    upload_dir: Path = Path("var/uploads")
    max_upload_bytes: int = 20_000_000
    session_days: int = 14
    presence_interval_seconds: int = 60

    @property
    def origin_set(self) -> set[str]:
        return {origin.strip().rstrip("/") for origin in self.allowed_origins.split(",") if origin.strip()}

    @property
    def host_set(self) -> set[str]:
        return {host.strip() for host in self.allowed_hosts.split(",") if host.strip()}


settings = Settings()
