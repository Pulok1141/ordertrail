import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


def _default_database_url() -> str:
    # Vercel functions can only write to /tmp, so the demo database lives there.
    if os.environ.get("VERCEL"):
        return "sqlite+aiosqlite:////tmp/ordertrail.db"
    return "sqlite+aiosqlite:///./ordertrail.db"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV_FILE) if ROOT_ENV_FILE.exists() else None,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    app_version: str = "0.1.0"
    api_port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000"

    # Supports both PostgreSQL 16 (postgresql+asyncpg://...) and zero-config SQLite dev fallback
    database_url: str = Field(default_factory=_default_database_url)

    # AI Extraction Provider ("mock" = $0 deterministic offline mode)
    ai_provider: Literal["mock", "gemini", "openai", "anthropic", "ollama"] = "mock"
    ai_model: str = "gemini-2.5-flash"
    gemini_api_key: str = ""
    openai_api_key: str = ""
    anthropic_api_key: str = ""
    ollama_base_url: str = "http://localhost:11434"

    # Burst debouncing & sliding context window
    burst_debounce_ms: int = 2500
    llm_context_window_messages: int = 8

    # Deterministic BDT delivery fees
    delivery_fee_dhaka_inside: int = 60
    delivery_fee_sub_dhaka: int = 100
    delivery_fee_dhaka_outside: int = 120

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def delivery_fees(self) -> dict[str, int]:
        return {
            "dhaka_inside": self.delivery_fee_dhaka_inside,
            "sub_dhaka": self.delivery_fee_sub_dhaka,
            "dhaka_outside": self.delivery_fee_dhaka_outside,
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
