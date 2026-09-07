import unittest
from datetime import date, datetime, timedelta
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.main import list_account_balance_dates, list_account_balances, update_account_balances
from app.models import AccountBalanceSnapshot, BankAccount, User
from app.schemas import AccountBalanceBatchUpdate, AccountBalanceInput
from app.security import ROLE_ADMIN, ROLE_DRAFTER, ROLE_ORDER_CREATOR, ROLE_REVIEWER


class AccountBalanceSnapshotTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()

    def _user(self, name: str, username: str, role: str) -> User:
        return User(
            name=name,
            username=username,
            password_hash="test",
            role=role,
            must_change_password=False,
            active=True,
        )

    def _seed(self, db: Session) -> tuple[User, BankAccount, BankAccount]:
        reviewer = self._user("复核审批", "reviewer", ROLE_REVIEWER)
        primary = BankAccount(
            name="运营主账户",
            bank_name="示例银行",
            account_no="622200001111",
            transfer_keeper="付款执行",
            authorization_keeper="复核审批",
            active=True,
        )
        reserve = BankAccount(
            name="项目备用账户",
            bank_name="示例银行",
            account_no="622200002222",
            transfer_keeper="付款执行",
            authorization_keeper="复核审批",
            active=True,
        )
        db.add_all([reviewer, primary, reserve])
        db.flush()
        return reviewer, primary, reserve

    def test_batch_create_update_and_date_summary(self) -> None:
        snapshot_date = date(2026, 8, 28)
        with Session(self.engine) as db:
            reviewer, primary, reserve = self._seed(db)
            created = update_account_balances(
                snapshot_date,
                AccountBalanceBatchUpdate(balances=[
                    AccountBalanceInput(account_id=primary.id, balance=Decimal("1000.25")),
                    AccountBalanceInput(account_id=reserve.id, balance=Decimal("-20.00")),
                ]),
                reviewer,
                db,
            )
            self.assertEqual([item.balance for item in created], [Decimal("1000.25"), Decimal("-20.00")])

            refreshed = update_account_balances(
                snapshot_date,
                AccountBalanceBatchUpdate(balances=[
                    AccountBalanceInput(
                        account_id=primary.id,
                        balance=Decimal("1100.00"),
                        expected_updated_at=created[0].updated_at,
                    ),
                    AccountBalanceInput(
                        account_id=reserve.id,
                        balance=Decimal("50.00"),
                        expected_updated_at=created[1].updated_at,
                    ),
                ]),
                reviewer,
                db,
            )
            self.assertEqual([item.balance for item in refreshed], [Decimal("1100.00"), Decimal("50.00")])
            self.assertTrue(all(item.updated_by == reviewer.name for item in refreshed))

            listed = list_account_balances(snapshot_date, reviewer, db)
            self.assertEqual(len(listed), 2)
            summaries = list_account_balance_dates(reviewer, 12, db)
            self.assertEqual(len(summaries), 1)
            self.assertEqual(summaries[0].recorded_count, 2)
            self.assertEqual(summaries[0].total_balance, Decimal("1150.00"))

    def test_stale_update_is_rejected_without_partial_write(self) -> None:
        snapshot_date = date(2026, 8, 28)
        with Session(self.engine) as db:
            reviewer, primary, reserve = self._seed(db)
            old_time = datetime.now() - timedelta(minutes=5)
            db.add_all([
                AccountBalanceSnapshot(
                    account_id=primary.id,
                    snapshot_date=snapshot_date,
                    balance=Decimal("100.00"),
                    created_by=reviewer.name,
                    updated_by=reviewer.name,
                    updated_at=old_time,
                ),
                AccountBalanceSnapshot(
                    account_id=reserve.id,
                    snapshot_date=snapshot_date,
                    balance=Decimal("200.00"),
                    created_by=reviewer.name,
                    updated_by=reviewer.name,
                    updated_at=old_time,
                ),
            ])
            db.commit()

            with self.assertRaises(HTTPException) as raised:
                update_account_balances(
                    snapshot_date,
                    AccountBalanceBatchUpdate(balances=[
                        AccountBalanceInput(account_id=primary.id, balance=Decimal("999.00"), expected_updated_at=old_time),
                        AccountBalanceInput(account_id=reserve.id, balance=Decimal("999.00"), expected_updated_at=None),
                    ]),
                    reviewer,
                    db,
                )
            self.assertEqual(raised.exception.status_code, 409)
            db.rollback()
            balances = list(db.scalars(select(AccountBalanceSnapshot).order_by(AccountBalanceSnapshot.account_id)))
            self.assertEqual([item.balance for item in balances], [Decimal("100.00"), Decimal("200.00")])

    def test_update_endpoint_accepts_any_ready_user(self) -> None:
        self.assertEqual(update_account_balances.__annotations__["current_user"], "ReadyUser")

    def test_any_ready_role_can_create_snapshot(self) -> None:
        roles = (
            ("草稿成员", "drafter", ROLE_DRAFTER),
            ("执行成员", "executor", ROLE_ORDER_CREATOR),
            ("审核成员", "reviewer-role", ROLE_REVIEWER),
            ("管理成员", "admin", ROLE_ADMIN),
        )
        with Session(self.engine) as db:
            _, primary, _ = self._seed(db)
            for index, (name, username, role) in enumerate(roles):
                actor = self._user(name, username, role)
                db.add(actor)
                db.flush()
                created = update_account_balances(
                    date(2026, 8, 20 + index),
                    AccountBalanceBatchUpdate(balances=[
                        AccountBalanceInput(account_id=primary.id, balance=Decimal("88.00")),
                    ]),
                    actor,
                    db,
                )
                self.assertEqual(created[0].updated_by, actor.name)
                self.assertEqual(created[0].balance, Decimal("88.00"))

    def test_future_snapshot_is_rejected(self) -> None:
        with Session(self.engine) as db:
            reviewer, primary, _ = self._seed(db)
            with self.assertRaises(HTTPException) as raised:
                update_account_balances(
                    date.today() + timedelta(days=1),
                    AccountBalanceBatchUpdate(balances=[
                        AccountBalanceInput(account_id=primary.id, balance=Decimal("1.00")),
                    ]),
                    reviewer,
                    db,
                )
            self.assertEqual(raised.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()
