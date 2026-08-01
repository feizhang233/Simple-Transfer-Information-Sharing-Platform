import unittest
from collections import Counter
from datetime import date
from decimal import Decimal

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

from app.database import Base
from app.models import BankAccount, Payment
from app.seed import merge_account_aliases, seed_screenshot_transfers


def make_account(name: str) -> BankAccount:
    return BankAccount(
        name=name,
        bank_name="测试银行",
        account_no=f"TEST-{name}",
        transfer_keeper="FEIZHANG",
        authorization_keeper="FEIZHANG",
        active=True,
    )


class SeedTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()

    def test_screenshot_seed_uses_canonical_accounts(self) -> None:
        with Session(self.engine) as db:
            seed_screenshot_transfers(db)
            seed_screenshot_transfers(db)

            names = set(db.scalars(select(BankAccount.name)))
            accounts = list(db.scalars(select(BankAccount)))
            statuses = Counter(db.scalars(select(Payment.status)))
            total = db.scalar(select(func.sum(Payment.amount)))

            self.assertEqual(len(names), 10)
            self.assertTrue({"佳驿工商", "佳驿农商", "佳驿邮政"}.issubset(names))
            self.assertFalse(any(name.startswith("中安佳驿") for name in names))
            self.assertTrue({"卓识华硕", "康唯海纳"}.issubset(names))
            self.assertFalse({"卓识华朔", "卓识华朔江苏", "北京康唯海纳科技有限公司"} & names)
            self.assertFalse(any("历史导入" in account.bank_name for account in accounts))
            self.assertEqual({account.transfer_keeper for account in accounts}, {"大博"})
            self.assertEqual({account.authorization_keeper for account in accounts}, {"朱姐"})
            self.assertEqual(db.scalar(select(func.count(Payment.id))), 34)
            self.assertEqual(statuses, {"COMPLETED": 32, "WAITING_AUTHORIZATION": 2})
            self.assertEqual(total, Decimal("1558825.91"))

    def test_merge_moves_existing_payment_relationships(self) -> None:
        with Session(self.engine) as db:
            alias = make_account("中安佳驿工商")
            canonical = make_account("佳驿工商")
            destination = make_account("佳驿农商")
            db.add_all([alias, canonical, destination])
            db.flush()
            payment = Payment(
                business_no="PAY-TEST-0001",
                payment_type="INTERNAL",
                payment_date=date(2026, 8, 1),
                account_id=alias.id,
                transfer_in_account_id=destination.id,
                amount=Decimal("100.00"),
                purpose="账户合并测试",
                created_by="FEIZHANG",
                status="WAITING_AUTHORIZATION",
                current_handler="FEIZHANG",
            )
            db.add(payment)
            db.commit()

            self.assertEqual(merge_account_aliases(db), 1)
            db.expire_all()

            merged_payment = db.scalar(select(Payment).where(Payment.business_no == "PAY-TEST-0001"))
            self.assertEqual(merged_payment.account.name, "佳驿工商")
            self.assertIsNone(db.scalar(select(BankAccount).where(BankAccount.name == "中安佳驿工商")))


if __name__ == "__main__":
    unittest.main()
