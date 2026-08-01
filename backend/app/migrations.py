from __future__ import annotations

from sqlalchemy import Engine, inspect, text


USER_COLUMNS = {
    "username": "VARCHAR(40) NULL",
    "password_hash": "TEXT NULL",
    "role": "VARCHAR(32) NOT NULL DEFAULT 'DRAFTER'",
    "must_change_password": "BOOLEAN NOT NULL DEFAULT 1",
}


def migrate_legacy_user_schema(engine: Engine) -> None:
    """为旧版简单用户表补齐登录与角色字段，无需手工执行 SQL。"""
    inspector = inspect(engine)
    if "users" not in inspector.get_table_names():
        return
    existing = {column["name"] for column in inspector.get_columns("users")}
    with engine.begin() as connection:
        for column, definition in USER_COLUMNS.items():
            if column not in existing:
                connection.execute(text(f"ALTER TABLE users ADD COLUMN {column} {definition}"))
        indexes = inspect(engine).get_indexes("users")
        has_unique_username = any(
            index.get("unique") and index.get("column_names") == ["username"]
            for index in indexes
        )
        if not has_unique_username:
            connection.execute(text("CREATE UNIQUE INDEX ux_users_username ON users (username)"))
