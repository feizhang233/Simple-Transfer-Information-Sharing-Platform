from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "款序共享付款台 API"
    database_url: str = "mysql+pymysql://payment:payment@mysql:3306/payment_platform?charset=utf8mb4"
    upload_dir: Path = Path("uploads")
    cors_origins: str = "http://localhost:3000"
    max_pdf_size_mb: int = 20
    seed_screenshot_data: bool = True
    initial_user_password: str = "ChangeMe123!"
    session_ttl_hours: int = 12

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    @property
    def allowed_origins(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
