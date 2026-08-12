import unittest

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.models import User
from app.security import ROLE_ADMIN, ROLE_ORDER_CREATOR, ROLE_REVIEWER, verify_password
from app.seed import ensure_admin_user, ensure_transfer_user, sync_users


class SeedTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()

    def test_sync_users_creates_generic_roles_idempotently(self) -> None:
        with Session(self.engine) as db:
            sync_users(db, "demo-password")
            sync_users(db, "demo-password")

            users = list(db.scalars(select(User).order_by(User.username)))
            self.assertEqual([user.username for user in users], ["user1", "user2", "user3"])
            self.assertEqual([user.name for user in users], ["财务录入", "付款执行", "复核审批"])
            self.assertEqual(
                {user.role for user in users},
                {ROLE_ADMIN, ROLE_ORDER_CREATOR, ROLE_REVIEWER},
            )
            self.assertEqual(users[0].role, ROLE_ADMIN)
            self.assertTrue(all(user.active and user.must_change_password for user in users))
            self.assertTrue(all(verify_password("demo-password", user.password_hash) for user in users))

    def test_ensure_admin_promotes_feizhang(self) -> None:
        with Session(self.engine) as db:
            user = User(
                username="feizhang",
                name="FEIZHANG",
                password_hash="x",
                role="DRAFTER",
                must_change_password=False,
                active=True,
            )
            db.add(user)
            db.commit()

            self.assertTrue(ensure_admin_user(db))
            self.assertFalse(ensure_admin_user(db))
            db.expire_all()
            self.assertEqual(db.scalar(select(User).where(User.name == "FEIZHANG")).role, ROLE_ADMIN)

    def test_ensure_transfer_user_promotes_dabo(self) -> None:
        with Session(self.engine) as db:
            user = User(
                username="user2",
                name="大博",
                password_hash="x",
                role="DRAFTER",
                must_change_password=False,
                active=True,
            )
            db.add(user)
            db.commit()

            self.assertTrue(ensure_transfer_user(db))
            self.assertFalse(ensure_transfer_user(db))
            db.expire_all()
            self.assertEqual(db.scalar(select(User).where(User.name == "大博")).role, ROLE_ORDER_CREATOR)


if __name__ == "__main__":
    unittest.main()
