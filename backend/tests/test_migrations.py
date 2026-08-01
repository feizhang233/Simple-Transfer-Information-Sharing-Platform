import unittest

from sqlalchemy import create_engine, inspect, text

from app.migrations import migrate_legacy_user_schema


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


if __name__ == "__main__":
    unittest.main()
