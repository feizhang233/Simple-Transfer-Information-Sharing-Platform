import unittest
from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.main import delete_payment, filtered_payment_query
from app.models import Payment, User
from app.security import ROLE_DRAFTER, ROLE_ORDER_CREATOR


class DeleteDraftAndSearchTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)

    def tearDown(self) -> None:
        self.engine.dispose()

    def _user(self, db: Session, name: str = "录入成员", role: str = ROLE_DRAFTER) -> User:
        user = User(
            name=name,
            username=name,
            password_hash="test",
            role=role,
            must_change_password=False,
            active=True,
        )
        db.add(user)
        db.flush()
        return user

    def _payment(self, db: Session, **overrides) -> Payment:
        values = {
            "business_no": "PAY-20260201-0001",
            "payment_type": "EXTERNAL",
            "payment_date": date(2026, 2, 1),
            "account_id": None,
            "source_account_name": "运营主账户",
            "amount": Decimal("100.00"),
            "purpose": "办公采购",
            "note": "季度办公用品",
            "created_by": "录入成员",
            "payee_name": "华润商贸有限公司",
            "payee_bank": "示例银行",
            "payee_account": "622200001111",
            "status": "DRAFT",
            "current_handler": "订单创建人",
        }
        values.update(overrides)
        payment = Payment(**values)
        db.add(payment)
        db.flush()
        return payment

    def test_keyword_fuzzy_matches_partial_business_no_and_note(self) -> None:
        with Session(self.engine) as db:
            self._payment(db, business_no="PAY-20260201-0099", note="特殊备注关键词XYZ")
            self._payment(db, business_no="PAY-20260301-0002", purpose="房租", note="其他")
            db.commit()

            by_partial_no = list(db.scalars(filtered_payment_query(
                status=None, payment_type=None, account_id=None, payee=None, company=None,
                date_from=None, date_to=None, created_from=None, created_to=None, keyword="0099",
            )).unique())
            self.assertEqual(len(by_partial_no), 1)
            self.assertEqual(by_partial_no[0].business_no, "PAY-20260201-0099")

            by_note = list(db.scalars(filtered_payment_query(
                status=None, payment_type=None, account_id=None, payee=None, company=None,
                date_from=None, date_to=None, created_from=None, created_to=None, keyword="关键词XYZ",
            )).unique())
            self.assertEqual(len(by_note), 1)

            by_company = list(db.scalars(filtered_payment_query(
                status=None, payment_type=None, account_id=None, payee=None, company="华润",
                date_from=None, date_to=None, created_from=None, created_to=None, keyword=None,
            )).unique())
            self.assertEqual(len(by_company), 2)

            empty_keyword = list(db.scalars(filtered_payment_query(
                status=None, payment_type=None, account_id=None, payee=None, company=None,
                date_from=None, date_to=None, created_from=None, created_to=None, keyword="   ",
            )).unique())
            self.assertEqual(len(empty_keyword), 2)


    def test_pending_status_filter_excludes_completed_payments(self) -> None:
        with Session(self.engine) as db:
            self._payment(db, business_no="PAY-20260201-0001", status="DRAFT")
            self._payment(db, business_no="PAY-20260201-0002", status="WAITING_TRANSFER")
            self._payment(db, business_no="PAY-20260201-0003", status="COMPLETED")
            db.commit()

            pending = list(db.scalars(filtered_payment_query(
                status="PENDING", payment_type=None, account_id=None, payee=None, company=None,
                date_from=None, date_to=None, created_from=None, created_to=None, keyword=None,
            )).unique())

            self.assertEqual({payment.business_no for payment in pending}, {"PAY-20260201-0001", "PAY-20260201-0002"})

    def test_delete_draft_succeeds_for_ready_user(self) -> None:
        with Session(self.engine) as db:
            user = self._user(db, role=ROLE_ORDER_CREATOR)
            payment = self._payment(db, status="DRAFT")
            db.commit()
            payment_id = payment.id

            delete_payment(payment_id, user, db)
            remaining = db.scalar(select(Payment).where(Payment.id == payment_id))
            self.assertIsNone(remaining)

    def test_delete_non_draft_is_rejected(self) -> None:
        with Session(self.engine) as db:
            user = self._user(db)
            payment = self._payment(db, status="WAITING_TRANSFER")
            db.commit()

            with self.assertRaises(HTTPException) as raised:
                delete_payment(payment.id, user, db)
            self.assertEqual(raised.exception.status_code, 409)
            self.assertIn("草稿", raised.exception.detail)

            still_there = db.scalar(select(Payment).where(Payment.id == payment.id))
            self.assertIsNotNone(still_there)


if __name__ == "__main__":
    unittest.main()
