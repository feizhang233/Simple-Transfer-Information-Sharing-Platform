import unittest

from sqlalchemy import create_engine, inspect, text

from app.migrations import migrate_legacy_user_schema, migrate_payment_flexibility_schema


class MigrationTests(unittest.TestCase):
    def test_legacy_users_table_is_upgraded_without_manual_sql(self) -> None:
        engine = create_engine("sqlite+pysqlite:///:memory:")
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY, name VARCHAR(40), active BOOLEAN)"))

        migrate_legacy_user_schema(engine)

        inspector = inspect(engine)
        columns = {column["name"] for column in inspector.get_columns("users")}
        self.assertTrue({"username", "password_hash", "role", "must_change_password"}.issubset(columns))
        self.assertTrue(any(index.get("unique") and index.get("column_names") == ["username"] for index in inspector.get_indexes("users")))
        engine.dispose()

    def test_existing_payment_source_name_is_backfilled(self) -> None:
        engine = create_engine("sqlite+pysqlite:///:memory:")
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE bank_accounts (id INTEGER PRIMARY KEY, name VARCHAR(100) NOT NULL)"))
            connection.execute(text("CREATE TABLE payments (id INTEGER PRIMARY KEY, account_id INTEGER NOT NULL)"))
            connection.execute(text("INSERT INTO bank_accounts (id, name) VALUES (1, '通用账户')"))
            connection.execute(text("INSERT INTO payments (id, account_id) VALUES (1, 1)"))

        migrate_payment_flexibility_schema(engine)

        columns = {column["name"] for column in inspect(engine).get_columns("payments")}
        self.assertIn("source_account_name", columns)
        with engine.connect() as connection:
            value = connection.execute(text("SELECT source_account_name FROM payments WHERE id = 1")).scalar_one()
        self.assertEqual(value, "通用账户")
        engine.dispose()


if __name__ == "__main__":
    unittest.main()
