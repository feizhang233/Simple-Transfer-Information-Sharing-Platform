import concurrent.futures
import tempfile
import unittest
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine, event, inspect, select, text
from sqlalchemy.orm import Session

from app.database import Base
from app.database_io import database_export, import_database
from app.main import create_payment, paged_payments, payment_summaries, update_payment_category, update_payment
from app.migrations import migrate_payment_category_schema
from app.models import OperationLog, Payment, User
from app.schemas import PaymentCategoryUpdate, PaymentCreate, PaymentUpdate


class OrderRefactorTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://")
        Base.metadata.create_all(self.engine)
        self.user = User(id=1, name="测试成员", username="tester", role="ADMIN", active=True, must_change_password=False)

    def tearDown(self):
        self.engine.dispose()

    def payload(self, **changes):
        return PaymentCreate(**{
            "payment_type": "EXTERNAL", "payment_date": date(2026, 9, 7), "amount": "100.25",
            "source_account_name": "待定", "purpose": "测试用途", "payee_name": "测试收款方",
            "payee_bank": "测试银行", "payee_account": "00001111", "category": "CONTRACT", **changes,
        })

    def page(self, db, **changes):
        return paged_payments(current_user=self.user, status=None, payment_type=None, account_id=None,
            payee=None, company=None, date_from=None, date_to=None, keyword=None,
            category=changes.pop("category", None), page=changes.pop("page", 1), page_size=changes.pop("page_size", 25), db=db, **changes)

    def test_short_numbers_preserve_legacy_imports_and_never_reuse_deleted_number(self):
        with Session(self.engine) as db:
            first = create_payment(self.payload(), self.user, db)
            self.assertEqual(first.business_no, "P000001")
            first.business_no = "PAY-20260801-1234"
            second = create_payment(self.payload(), self.user, db)
            self.assertEqual(second.business_no, "P000002")
            imported = create_payment(self.payload(), self.user, db)
            imported.business_no = "P000004"
            db.commit()
            # Sequence must skip the imported identifier, regardless of its PK.
            fourth = create_payment(self.payload(), self.user, db)
            self.assertEqual(fourth.business_no, "P000005")
            db.delete(fourth); db.commit()
            self.assertEqual(create_payment(self.payload(), self.user, db).business_no, "P000006")
            self.assertEqual(first.business_no, "PAY-20260801-1234")

    def test_pages_are_bounded_clamped_and_totals_cover_all_filtered_rows(self):
        with Session(self.engine) as db:
            for index in range(28):
                create_payment(self.payload(category="WAGES" if index == 27 else "CONTRACT"), self.user, db)
            first = self.page(db, category="CONTRACT")
            self.assertEqual((first["total"], len(first["items"])), (27, 25))
            self.assertEqual(first["total_amount"], Decimal("2706.75"))
            last = self.page(db, category="CONTRACT", page=99)
            self.assertEqual((last["page"], len(last["items"])), (2, 2))
            self.assertFalse({row.id for row in first["items"]} & {row.id for row in last["items"]})

    def test_category_change_checks_conflicts_permissions_and_audits(self):
        with Session(self.engine) as db:
            payment = create_payment(self.payload(), self.user, db)
            original = payment.updated_at
            result = update_payment_category(payment.id, PaymentCategoryUpdate(category="GENERAL", expected_updated_at=original), self.user, db)
            self.assertEqual(result.category, "GENERAL")
            self.assertEqual(result.amount, Decimal("100.25"))
            self.assertEqual(db.scalar(select(OperationLog).where(OperationLog.action == "CHANGE_CATEGORY")).operator, self.user.name)
            with self.assertRaises(HTTPException) as error:
                update_payment_category(payment.id, PaymentCategoryUpdate(category="WAGES", expected_updated_at=original), self.user, db)
            self.assertEqual(error.exception.status_code, 409)
            payment.status = "COMPLETED"; db.commit()
            with self.assertRaises(HTTPException) as error:
                update_payment_category(payment.id, PaymentCategoryUpdate(category="WAGES", expected_updated_at=payment.updated_at), self.user, db)
            self.assertEqual(error.exception.status_code, 403)
            self.user.username = "feizhang"
            self.assertEqual(update_payment_category(payment.id, PaymentCategoryUpdate(category="WAGES", expected_updated_at=payment.updated_at), self.user, db).category, "WAGES")

    def test_category_roundtrip_and_old_backups(self):
        with Session(self.engine) as db:
            create_payment(self.payload(category="WAGES"), self.user, db)
            exported = database_export(db)
            import_database(db, exported)
            self.assertEqual(db.scalar(select(Payment)).category, "WAGES")
            exported["payments"][0].pop("category")
            import_database(db, exported)
            self.assertEqual(db.scalar(select(Payment)).category, "UNCATEGORIZED")

            exported["payments"][0]["category"] = "WRONG"
            with self.assertRaises(HTTPException): import_database(db, exported)
            self.assertEqual(db.scalar(select(Payment)).category, "UNCATEGORIZED")

    def test_legacy_client_edit_preserves_existing_classification(self):
        with Session(self.engine) as db:
            payment = create_payment(self.payload(category="WAGES"), self.user, db)
            data = self.payload().model_dump(exclude={"category"})
            data["purpose"] = "仅修改用途"
            updated = update_payment(payment.id, PaymentUpdate(**data), self.user, db)
            self.assertEqual(updated.category, "WAGES")
            self.assertEqual(updated.purpose, "仅修改用途")

    def test_summary_does_not_load_receipts_or_unbounded_logs(self):
        with Session(self.engine) as db:
            payment = create_payment(self.payload(), self.user, db)
            for index in range(60):
                db.add(OperationLog(payment_id=payment.id, operator="测试", action="EDIT", content="修改", created_at=datetime.now() + timedelta(seconds=index)))
            db.commit(); db.expunge_all()
            queries = []
            def capture(_connection, _cursor, statement, *_): queries.append(statement)
            event.listen(self.engine, "before_cursor_execute", capture)
            try: result = payment_summaries(self.user, db)
            finally: event.remove(self.engine, "before_cursor_execute", capture)
            self.assertEqual(sum(len(row["logs"]) for row in result), 20)
            self.assertTrue(all("receipts" not in row for row in result))
            self.assertEqual(len(queries), 2)

    def test_legacy_category_migration_is_idempotent(self):
        engine = create_engine("sqlite://")
        with engine.begin() as connection:
            connection.execute(text("CREATE TABLE payments (id INTEGER PRIMARY KEY, business_no VARCHAR(32))"))
            connection.execute(text("INSERT INTO payments VALUES (1, 'PAY-OLD-0001')"))
        migrate_payment_category_schema(engine)
        migrate_payment_category_schema(engine)
        with engine.connect() as connection:
            self.assertEqual(connection.execute(text("SELECT category, business_no FROM payments")).one(), ("UNCATEGORIZED", "PAY-OLD-0001"))
        self.assertTrue(any(index["column_names"] == ["category"] for index in inspect(engine).get_indexes("payments")))
        engine.dispose()

    def test_invalid_category_and_blank_payee_rejected(self):
        for fields in ({"category": "OTHER"}, {"payee_name": "   "}, {"purpose": "   "}, {"amount": "1.001"}):
            with self.subTest(fields=fields), self.assertRaises(ValidationError): self.payload(**fields)

    def test_concurrent_creates_get_distinct_short_numbers(self):
        with tempfile.TemporaryDirectory() as directory:
            engine = create_engine(f"sqlite:///{Path(directory) / 'orders.db'}", connect_args={"timeout": 10})
            Base.metadata.create_all(engine)
            def create(_):
                with Session(engine) as db:
                    return create_payment(self.payload(), self.user, db).business_no
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                numbers = list(pool.map(create, range(12)))
            self.assertEqual(len(set(numbers)), 12)
            self.assertEqual(sorted(numbers), [f"P{index:06d}" for index in range(1, 13)])
            engine.dispose()
