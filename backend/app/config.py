"""Application settings, loaded from environment variables / backend/.env."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    app_env: Literal["development", "test", "production"] = "development"
    app_name: str = "CampCart API"
    api_public_url: str = "http://localhost:8000"

    # --- Database -------------------------------------------------------
    database_url: str = Field(default="", description="postgresql://user:pass@host:5432/db")
    db_pool_size: int = 5
    db_statement_timeout_ms: int = 15000

    # --- Auth & sessions ------------------------------------------------
    auth_provider: Literal["local", "supabase"] = "local"
    jwt_secret: str = Field(default="", min_length=0)
    jwt_issuer: str = "campcart-api"
    access_token_minutes: int = 15
    student_refresh_days: int = 30
    admin_refresh_hours: int = 12
    # Fernet key (urlsafe base64, 32 bytes) used to encrypt admin TOTP secrets at rest.
    encryption_key: str = ""
    otp_ttl_minutes: int = 10
    otp_max_attempts: int = 5
    login_max_failures: int = 5
    login_lockout_minutes: int = 15
    # Development only: return OTP codes in API responses when no email transport exists.
    dev_expose_otp: bool = False

    # --- Supabase (only when AUTH_PROVIDER=supabase / STORAGE_PROVIDER=supabase)
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""

    # --- Storage --------------------------------------------------------
    storage_provider: Literal["local", "supabase"] = "local"
    local_storage_dir: Path = BACKEND_DIR / "var" / "storage"
    signed_url_ttl_seconds: int = 3600
    clamav_host: str = ""          # optional malware scanning via clamd
    clamav_port: int = 3310

    # --- Email ----------------------------------------------------------
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = "CampCart <no-reply@campcart.app>"
    smtp_starttls: bool = True

    # --- Push -----------------------------------------------------------
    push_enabled: bool = True
    expo_access_token: str = ""

    # --- HTTP -----------------------------------------------------------
    cors_origins: str = "http://localhost:5173,http://localhost:8081,http://localhost:19006"
    trusted_proxy_count: int = 0   # set to 1 behind Render/Vercel-style proxies
    rate_limit_enabled: bool = True
    background_jobs_enabled: bool = True

    @field_validator("database_url")
    @classmethod
    def _normalise_db_url(cls, v: str) -> str:
        if v.startswith("postgres://"):
            v = "postgresql://" + v[len("postgres://"):]
        if v.startswith("postgresql://"):
            v = "postgresql+psycopg://" + v[len("postgresql://"):]
        return v

    @model_validator(mode="after")
    def _check_production(self) -> Settings:
        if self.app_env == "production":
            problems = []
            if len(self.jwt_secret) < 32:
                problems.append("JWT_SECRET must be at least 32 characters")
            if not self.encryption_key:
                problems.append("ENCRYPTION_KEY is required")
            if self.dev_expose_otp:
                problems.append("DEV_EXPOSE_OTP must be false in production")
            if self.auth_provider == "local" and not self.smtp_host:
                problems.append("SMTP_HOST is required for the local auth provider in production")
            if "*" in self.cors_origins:
                problems.append("CORS_ORIGINS must not contain '*'")
            if problems:
                raise ValueError("Invalid production configuration: " + "; ".join(problems))
        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"


@lru_cache
def get_settings() -> Settings:
    s = Settings()
    if not s.jwt_secret:
        if s.app_env == "production":  # pragma: no cover - guarded by validator too
            raise RuntimeError("JWT_SECRET is required")
        # Development convenience only: random per-process secret.
        import secrets

        s.jwt_secret = secrets.token_urlsafe(48)
    return s
