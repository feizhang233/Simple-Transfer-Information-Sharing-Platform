import unittest
from datetime import date, datetime
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.main import create_payment, repeat_payment
from app.models import BankAccount, OperationLog, Payment, Receipt, User
from app.schemas import PaymentCreate, RepeatPaymentAction
from app.security import ROLE_DRAFTER


class RepeatPaymentTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()

    def _user(self, db: Session, name: str = "录入成员") -> User:
        user = User(
            name=name,
            username=name,
            password_hash="test",
            role=ROLE_DRAFTER,
            must_change_password=False,
            active=True,
        )
        db.add(user)
        db.flush()
        return user

    def _accounts(self, db: Session) -> tuple[BankAccount, BankAccount]:
        source = BankAccount(
            name="运营主账户",
            bank_name="示例银行",
            account_no="622200001111",
            transfer_keeper="付款执行",
            authorization_keeper="复核审批",
            active=True,
        )
        target = BankAccount(
            name="备用账户",
            bank_name="示例银行",
            account_no="622200002222",
            transfer_keeper="付款执行",
            authorization_keeper="复核审批",
            active=True,
        )
        db.add_all([source, target])
        db.flush()
        return source, target

    def test_repeat_completed_external_payment_creates_today_draft(self) -> None:
        with Session(self.engine) as db:
            user = self._user(db)
            source_account, _ = self._accounts(db)
            source = Payment(
                business_no="PAY-20260305-0001",
                category="CONTRACT",
                payment_type="EXTERNAL",
                payment_date=date(2026, 3, 5),
                account_id=source_account.id,
                source_account_name="运营主账户",
                amount=Decimal("1280.50"),
                purpose="供应商货款",
                note="按月结算",
                created_by="财务录入",
                payee_name="甲公司",
                payee_bank="收款银行",
                payee_account="88880001",
                status="COMPLETED",
                current_handler="—",
                actual_transfer_date=date(2026, 3, 6),
                transferrer="付款执行",
                authorizer="复核审批",
                completed_at=datetime(2026, 3, 7, 10, 0),
            )
            db.add(source)
            db.flush()
            db.add(Receipt(
                payment_id=source.id,
                original_filename="receipt.pdf",
                stored_filename="receipt-stored.pdf",
                content_type="application/pdf",
                size_bytes=2048,
                uploaded_by="财务录入",
            ))
            db.commit()

            repeated = repeat_payment(
                source.id,
                RepeatPaymentAction(payment_date=date(2026, 9, 1), note="本月再付一笔"),
                user,
                db,
            )

            self.assertNotEqual(repeated.id, source.id)
            self.assertEqual(repeated.status, "DRAFT")
            self.assertEqual(repeated.payment_date, date(2026, 9, 1))
            self.assertEqual(repeated.business_no, "P000001")
            self.assertEqual(repeated.payment_type, "EXTERNAL")
            self.assertEqual(repeated.category, "CONTRACT")
            self.assertEqual(repeated.account_id, source_account.id)
            self.assertEqual(repeated.source_account_name, "运营主账户")
            self.assertEqual(repeated.amount, Decimal("1280.50"))
            self.assertEqual(repeated.purpose, "供应商货款")
            self.assertEqual(repeated.note, "按月结算")
            self.assertEqual(repeated.payee_name, "甲公司")
            self.assertEqual(repeated.payee_bank, "收款银行")
            self.assertEqual(repeated.payee_account, "88880001")
            self.assertEqual(repeated.created_by, user.name)
            self.assertEqual(repeated.current_handler, user.name)
            self.assertIsNone(repeated.completed_at)
            self.assertIsNone(repeated.actual_transfer_date)
            self.assertIsNone(repeated.transferrer)
            self.assertIsNone(repeated.authorizer)
            self.assertEqual(repeated.receipts, [])

            log = db.scalar(select(OperationLog).where(OperationLog.payment_id == repeated.id))
            self.assertIsNotNone(log)
            self.assertEqual(log.content, "根据历史订单创建草稿")
            self.assertIn("PAY-20260305-0001", log.note or "")
            self.assertIn("本月再付一笔", log.note or "")

            original = db.get(Payment, source.id)
            self.assertEqual(original.status, "COMPLETED")
            self.assertEqual(len([item for item in original.receipts if not item.deleted]), 1)

    def test_repeat_internal_transfer_keeps_accounts_and_clears_payee(self) -> None:
        with Session(self.engine) as db:
            user = self._user(db)
            source_account, target_account = self._accounts(db)
            source = Payment(
                business_no="PAY-20260318-0002",
                payment_type="INTERNAL",
                payment_date=date(2026, 3, 18),
                account_id=source_account.id,
                transfer_in_account_id=target_account.id,
                source_account_name="运营主账户",
                amount=Decimal("40.00"),
                purpose="内部调拨",
                created_by="财务录入",
                payee_name="不应带入",
                status="COMPLETED",
                current_handler="—",
            )
            db.add(source)
            db.commit()

            repeated = repeat_payment(source.id, RepeatPaymentAction(payment_date=date(2026, 9, 1)), user, db)
            self.assertEqual(repeated.payment_type, "INTERNAL")
            self.assertEqual(repeated.account_id, source_account.id)
            self.assertEqual(repeated.transfer_in_account_id, target_account.id)
            self.assertIsNone(repeated.payee_name)
            self.assertEqual(repeated.status, "DRAFT")

    def test_repeat_pending_source_account_is_allowed(self) -> None:
        with Session(self.engine) as db:
            user = self._user(db)
            source = Payment(
                business_no="PAY-20260801-0008",
                payment_type="EXTERNAL",
                payment_date=date(2026, 8, 1),
                account_id=None,
                source_account_name="待定",
                amount=Decimal("10.00"),
                purpose="账户待补充",
                created_by="财务录入",
                payee_name="乙公司",
                payee_bank="示例银行",
                payee_account="00004444",
                status="COMPLETED",
                current_handler="—",
            )
            db.add(source)
            db.commit()

            repeated = repeat_payment(source.id, RepeatPaymentAction(payment_date=date(2026, 9, 1)), user, db)
            self.assertIsNone(repeated.account_id)
            self.assertEqual(repeated.source_account_name, "待定")
            self.assertEqual(repeated.status, "DRAFT")

    def test_repeat_rejects_inactive_source_account(self) -> None:
        with Session(self.engine) as db:
            user = self._user(db)
            source_account, _ = self._accounts(db)
            source_account.active = False
            source = Payment(
                business_no="PAY-20260305-0009",
                payment_type="EXTERNAL",
                payment_date=date(2026, 3, 5),
                account_id=source_account.id,
                source_account_name="运营主账户",
                amount=Decimal("10.00"),
                purpose="旧账户付款",
                created_by="财务录入",
                payee_name="甲公司",
                payee_bank="收款银行",
                payee_account="88880001",
                status="COMPLETED",
                current_handler="—",
            )
            db.add(source)
            db.commit()

            with self.assertRaises(HTTPException) as raised:
                repeat_payment(source.id, RepeatPaymentAction(payment_date=date(2026, 9, 1)), user, db)
            self.assertEqual(raised.exception.status_code, 409)
            self.assertIn("停用", raised.exception.detail)

    def test_create_payment_records_repeated_from_business_no(self) -> None:
        with Session(self.engine) as db:
            user = self._user(db)
            source = Payment(
                business_no="PAY-20260101-0001",
                payment_type="EXTERNAL",
                payment_date=date(2026, 1, 1),
                account_id=None,
                source_account_name="待定",
                amount=Decimal("3.00"),
                purpose="历史用途",
                created_by="财务录入",
                payee_name="丙公司",
                payee_bank="示例银行",
                payee_account="5555",
                status="COMPLETED",
                current_handler="—",
            )
            db.add(source)
            db.commit()

            created = create_payment(
                PaymentCreate(
                    payment_type="EXTERNAL",
                    payment_date=date(2026, 9, 1),
                    account_id=None,
                    source_account_name="待定",
                    amount=Decimal("5.00"),
                    purpose="调整后的用途",
                    payee_name="丙公司",
                    payee_bank="示例银行",
                    payee_account="5555",
                    repeated_from_id=source.id,
                ),
                user,
                db,
            )
            self.assertEqual(created.status, "DRAFT")
            self.assertEqual(created.purpose, "调整后的用途")
            log = db.scalar(select(OperationLog).where(OperationLog.payment_id == created.id))
            self.assertEqual(log.content, "根据历史订单创建草稿")
            self.assertEqual(log.note, "重复自 PAY-20260101-0001")

    def test_repeat_missing_payment_is_not_found(self) -> None:
        with Session(self.engine) as db:
            user = self._user(db)
            with self.assertRaises(HTTPException) as raised:
                repeat_payment(999, RepeatPaymentAction(), user, db)
            self.assertEqual(raised.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
