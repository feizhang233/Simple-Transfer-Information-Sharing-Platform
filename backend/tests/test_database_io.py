import unittest
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.database_io import database_export, import_database
from app.models import AccountBalanceSnapshot, BankAccount, OperationLog, Payment


class DatabaseIOTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()

    def test_round_trip_replaces_financial_data_and_preserves_operation_logs(self) -> None:
        with Session(self.engine) as db:
            source = BankAccount(name="付款账户", bank_name="示例银行", account_no="00001111", transfer_keeper="付款执行", authorization_keeper="复核审批", active=True)
            target = BankAccount(name="收款账户", bank_name="示例银行", account_no="00002222", transfer_keeper="付款执行", authorization_keeper="复核审批", active=True)
            db.add_all([source, target])
            db.flush()
            db.add(AccountBalanceSnapshot(
                account_id=source.id,
                snapshot_date=date(2025, 1, 15),
                balance=Decimal("9876.54"),
                created_by="复核审批",
                updated_by="复核审批",
            ))
            payment = Payment(
                business_no="PAY-20250115-0001", payment_type="INTERNAL", payment_date=date(2025, 1, 15),
                account_id=source.id, transfer_in_account_id=target.id, amount=Decimal("123.45"), purpose="测试导入导出",
                created_by="财务录入", status="COMPLETED", current_handler="—", completed_at=datetime(2025, 1, 15, 12, 0),
            )
            payment.logs.append(OperationLog(operator="复核审批", action="COMPLETE", content="完成付款", note="测试", created_at=datetime(2025, 1, 15, 12, 0)))
            db.add(payment)
            db.add(Payment(
                business_no="PAY-20250116-0002", payment_type="EXTERNAL", payment_date=date(2025, 1, 16),
                account_id=None, source_account_name="项目备用账户", amount=Decimal("88.00"), purpose="自由账户测试",
                created_by="财务录入", payee_name="示例收款方", payee_bank="示例银行", payee_account="00003333",
                status="WAITING_PDF", current_handler="财务录入",
            ))
            db.commit()

            exported = database_export(db)
            self.assertEqual(exported["format"], "payment-platform-database")
            self.assertEqual(len(exported["accounts"]), 2)
            self.assertEqual(len(exported["payments"]), 2)
            self.assertEqual(len(exported["operation_logs"]), 1)
            self.assertEqual(len(exported["account_balances"]), 1)

            db.add(BankAccount(name="临时账户", bank_name="示例银行", account_no="0000", transfer_keeper="付款执行", authorization_keeper="复核审批"))
            db.commit()
            result = import_database(db, exported)

            self.assertEqual(result, {"accounts": 2, "account_balances": 1, "payments": 2, "operation_logs": 1})
            self.assertEqual([account.name for account in db.scalars(select(BankAccount).order_by(BankAccount.name))], ["付款账户", "收款账户"])
            restored = db.scalar(select(Payment).where(Payment.business_no == "PAY-20250115-0001"))
            self.assertIsNotNone(restored)
            self.assertEqual(restored.amount, Decimal("123.45"))
            self.assertEqual(restored.logs[0].operator, "复核审批")
            external = db.scalar(select(Payment).where(Payment.business_no == "PAY-20250116-0002"))
            self.assertIsNone(external.account_id)
            self.assertEqual(external.source_account_name, "项目备用账户")
            restored_balance = db.scalar(select(AccountBalanceSnapshot))
            self.assertIsNotNone(restored_balance)
            self.assertEqual(restored_balance.balance, Decimal("9876.54"))
            self.assertEqual(db.get(BankAccount, restored_balance.account_id).name, "付款账户")


if __name__ == "__main__":
    unittest.main()
