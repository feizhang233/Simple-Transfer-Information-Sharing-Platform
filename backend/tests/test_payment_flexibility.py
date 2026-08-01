import unittest
from datetime import date
from decimal import Decimal

from pydantic import ValidationError
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.main import complete_payment, update_payment
from app.models import OperationLog, Payment, User
from app.schemas import CompleteAction, PaymentCreate, PaymentUpdate
from app.security import ROLE_DRAFTER


class PaymentFlexibilityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()

    def test_external_payment_accepts_a_free_text_source_account(self) -> None:
        payload = PaymentCreate(
            payment_type="EXTERNAL",
            payment_date=date(2025, 2, 1),
            account_id=None,
            source_account_name="临时项目账户",
            amount=Decimal("10.00"),
            purpose="通用测试",
            payee_name="示例收款方",
            payee_bank="示例银行",
            payee_account="00004444",
        )
        self.assertIsNone(payload.account_id)
        self.assertEqual(payload.source_account_name, "临时项目账户")

        with self.assertRaises(ValidationError):
            PaymentCreate(
                payment_type="INTERNAL",
                payment_date=date(2025, 2, 1),
                amount=Decimal("10.00"),
                purpose="缺少内部账户",
            )

    def test_record_can_be_edited_in_any_state_and_completed_without_pdf(self) -> None:
        with Session(self.engine) as db:
            user = User(name="协作成员", username="member", password_hash="test", role=ROLE_DRAFTER, must_change_password=False, active=True)
            payment = Payment(
                business_no="PAY-FLEX-0001",
                payment_type="EXTERNAL",
                payment_date=date(2025, 2, 1),
                account_id=None,
                source_account_name="原付款账户",
                amount=Decimal("10.00"),
                purpose="原用途",
                created_by=user.name,
                payee_name="示例收款方",
                payee_bank="示例银行",
                payee_account="00004444",
                status="WAITING_AUTHORIZATION",
                current_handler=user.name,
            )
            db.add_all([user, payment])
            db.commit()

            updated = update_payment(
                payment.id,
                PaymentUpdate(
                    payment_type="EXTERNAL",
                    payment_date=date(2025, 2, 2),
                    account_id=None,
                    source_account_name="自由修改后的账户",
                    amount=Decimal("20.00"),
                    purpose="更新后的用途",
                    payee_name="示例收款方",
                    payee_bank="示例银行",
                    payee_account="00004444",
                    status="WAITING_PDF",
                    change_note="测试自由编辑",
                ),
                user,
                db,
            )
            self.assertEqual(updated.status, "WAITING_PDF")
            self.assertEqual(updated.source_account_name, "自由修改后的账户")

            completed = complete_payment(payment.id, CompleteAction(skip_receipt=True), user, db)
            self.assertEqual(completed.status, "COMPLETED")
            log = db.scalar(select(OperationLog).where(OperationLog.payment_id == payment.id).order_by(OperationLog.id.desc()))
            self.assertEqual(log.content, "跳过 PDF 回单并完成付款")


if __name__ == "__main__":
    unittest.main()
