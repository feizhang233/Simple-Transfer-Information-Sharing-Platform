from __future__ import annotations

from sqlalchemy import Engine, inspect, text


USER_COLUMNS = {
    "username": "VARCHAR(40) NULL",
    "password_hash": "TEXT NULL",
    "role": "VARCHAR(32) NOT NULL DEFAULT 'DRAFTER'",
    "must_change_password": "BOOLEAN NOT NULL DEFAULT 1",
}


def migrate_payment_category_schema(engine: Engine) -> None:
    inspector = inspect(engine)
    if "payments" not in inspector.get_table_names():
        return
    columns = {column["name"] for column in inspector.get_columns("payments")}
    with engine.begin() as connection:
        if "category" not in columns:
            connection.execute(text("ALTER TABLE payments ADD COLUMN category VARCHAR(24) NOT NULL DEFAULT 'UNCATEGORIZED'"))
        indexes = inspect(connection).get_indexes("payments")
        if not any(index.get("column_names") == ["category"] for index in indexes):
            connection.execute(text("CREATE INDEX ix_payments_category ON payments (category)"))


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


def migrate_payment_flexibility_schema(engine: Engine) -> None:
    """为对外付款增加自由填写账户，并在支持的数据库中放宽账户外键。"""
    inspector = inspect(engine)
    if "payments" not in inspector.get_table_names():
        return
    columns = {column["name"]: column for column in inspector.get_columns("payments")}
    with engine.begin() as connection:
        if "source_account_name" not in columns:
            connection.execute(text("ALTER TABLE payments ADD COLUMN source_account_name VARCHAR(180) NULL"))
        connection.execute(text(
            "UPDATE payments SET source_account_name = "
            "(SELECT bank_accounts.name FROM bank_accounts WHERE bank_accounts.id = payments.account_id) "
            "WHERE source_account_name IS NULL AND account_id IS NOT NULL"
        ))
        if not columns.get("account_id", {}).get("nullable", True):
            if engine.dialect.name in {"mysql", "mariadb"}:
                connection.execute(text("ALTER TABLE payments MODIFY COLUMN account_id INTEGER NULL"))
            elif engine.dialect.name == "postgresql":
                connection.execute(text("ALTER TABLE payments ALTER COLUMN account_id DROP NOT NULL"))
