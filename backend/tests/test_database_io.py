import unittest
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.database_io import database_export, import_database
from app.models import BankAccount, OperationLog, Payment


class DatabaseIOTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()

    def test_round_trip_replaces_financial_data_and_preserves_operation_logs(self) -> None:
        with Session(self.engine) as db:
            source = BankAccount(name="付款账户", bank_name="测试银行", account_no="00112233", transfer_keeper="FEIZHANG", authorization_keeper="朱姐", active=True)
            target = BankAccount(name="收款账户", bank_name="测试银行", account_no="99887766", transfer_keeper="大博", authorization_keeper="朱姐", active=True)
            db.add_all([source, target])
            db.flush()
            payment = Payment(
                business_no="PAY-20260801-0001", payment_type="INTERNAL", payment_date=date(2026, 8, 1),
                account_id=source.id, transfer_in_account_id=target.id, amount=Decimal("123.45"), purpose="测试导入导出",
                created_by="FEIZHANG", status="COMPLETED", current_handler="—", completed_at=datetime(2026, 8, 1, 12, 0),
            )
            payment.logs.append(OperationLog(operator="朱姐", action="COMPLETE", content="完成付款", note="测试", created_at=datetime(2026, 8, 1, 12, 0)))
            db.add(payment)
            db.commit()

            exported = database_export(db)
            self.assertEqual(exported["format"], "payment-platform-database")
            self.assertEqual(len(exported["accounts"]), 2)
            self.assertEqual(len(exported["payments"]), 1)
            self.assertEqual(len(exported["operation_logs"]), 1)

            db.add(BankAccount(name="临时账户", bank_name="测试", account_no="0000", transfer_keeper="FEIZHANG", authorization_keeper="朱姐"))
            db.commit()
            result = import_database(db, exported)

            self.assertEqual(result, {"accounts": 2, "payments": 1, "operation_logs": 1})
            self.assertEqual([account.name for account in db.scalars(select(BankAccount).order_by(BankAccount.name))], ["付款账户", "收款账户"])
            restored = db.scalar(select(Payment).where(Payment.business_no == "PAY-20260801-0001"))
            self.assertIsNotNone(restored)
            self.assertEqual(restored.amount, Decimal("123.45"))
            self.assertEqual(restored.logs[0].operator, "朱姐")


if __name__ == "__main__":
    unittest.main()
