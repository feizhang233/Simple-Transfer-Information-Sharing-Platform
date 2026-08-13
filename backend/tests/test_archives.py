import tempfile
import unittest
from datetime import date
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from openpyxl import load_workbook
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.archives import (
    archive_file_path,
    build_summaries,
    ensure_due_monthly_archives,
    generate_archive,
    last_due_month,
    load_accounts,
    resolve_period,
)
from app.database import Base
from app.models import BankAccount, Payment, PaymentArchive


class ArchiveLogicTests(unittest.TestCase):
    def test_last_due_month_starts_on_the_tenth(self) -> None:
        self.assertEqual(last_due_month(date(2026, 4, 10)), (2026, 3))
        self.assertEqual(last_due_month(date(2026, 4, 9)), (2026, 2))
        self.assertEqual(last_due_month(date(2026, 1, 10)), (2025, 12))
        self.assertEqual(last_due_month(date(2026, 1, 9)), (2025, 11))

    def test_resolve_period_covers_month_quarter_year_and_custom(self) -> None:
        key, label, start, end = resolve_period("MONTH", year=2026, month=3)
        self.assertEqual((key, label, start, end), ("2026-03", "2026年3月", date(2026, 3, 1), date(2026, 3, 31)))
        key, label, start, end = resolve_period("QUARTER", year=2026, quarter=1)
        self.assertEqual((key, label, start, end), ("2026-Q1", "2026年第1季度", date(2026, 1, 1), date(2026, 3, 31)))
        key, label, start, end = resolve_period("YEAR", year=2026)
        self.assertEqual((key, label, start, end), ("2026", "2026年", date(2026, 1, 1), date(2026, 12, 31)))
        key, label, start, end = resolve_period("CUSTOM", date_from=date(2026, 2, 10), date_to=date(2026, 3, 8))
        self.assertEqual(key, "2026-02-10_2026-03-08")
        self.assertEqual(label, "2026-02-10 至 2026-03-08")


class ArchiveExportTests(unittest.TestCase):
    def setUp(self) -> None:
        self.engine = create_engine("sqlite+pysqlite:///:memory:")
        Base.metadata.create_all(self.engine)
        self.tmpdir = tempfile.TemporaryDirectory()
        self.settings_patch = patch("app.archives.get_settings")
        settings = self.settings_patch.start()
        settings.return_value.upload_dir = Path(self.tmpdir.name)

    def tearDown(self) -> None:
        self.settings_patch.stop()
        self.tmpdir.cleanup()
        self.engine.dispose()

    def _seed(self, db: Session) -> None:
        source = BankAccount(name="运营主账户", bank_name="示例银行", account_no="622200001111", transfer_keeper="付款执行", authorization_keeper="复核审批", active=True)
        target = BankAccount(name="备用账户", bank_name="示例银行", account_no="622200002222", transfer_keeper="付款执行", authorization_keeper="复核审批", active=True)
        db.add_all([source, target])
        db.flush()
        db.add_all([
            Payment(
                business_no="PAY-20260305-0001", payment_type="EXTERNAL", payment_date=date(2026, 3, 5),
                account_id=source.id, source_account_name="运营主账户", amount=Decimal("100.00"), purpose="供应商货款",
                created_by="财务录入", payee_name="甲公司", payee_bank="收款银行", payee_account="88880001",
                status="COMPLETED", current_handler="—",
            ),
            Payment(
                business_no="PAY-20260318-0002", payment_type="INTERNAL", payment_date=date(2026, 3, 18),
                account_id=source.id, transfer_in_account_id=target.id, source_account_name="运营主账户",
                amount=Decimal("40.00"), purpose="内部调拨", created_by="财务录入", status="COMPLETED", current_handler="—",
            ),
            Payment(
                business_no="PAY-20260208-0003", payment_type="EXTERNAL", payment_date=date(2026, 2, 8),
                account_id=source.id, source_account_name="运营主账户", amount=Decimal("20.00"), purpose="二月费用",
                created_by="财务录入", payee_name="乙公司", payee_bank="收款银行", payee_account="88880002",
                status="COMPLETED", current_handler="—",
            ),
        ])
        db.commit()

    def test_report_groups_by_payer_and_payment_type(self) -> None:
        with Session(self.engine) as db:
            self._seed(db)
            payments = [item for item in db.scalars(select(Payment)) if item.payment_date.month == 3]
            accounts = load_accounts(db)
            payer_rows, type_rows = build_summaries(payments, accounts)
            self.assertEqual(len(payer_rows), 1)
            self.assertEqual(payer_rows[0]["payer"], "运营主账户")
            self.assertEqual(payer_rows[0]["count"], 2)
            self.assertEqual(payer_rows[0]["amount"], Decimal("140.00"))
            self.assertEqual(payer_rows[0]["external_amount"], Decimal("100.00"))
            self.assertEqual(payer_rows[0]["internal_amount"], Decimal("40.00"))
            by_type = {item["payment_type"]: item for item in type_rows}
            self.assertEqual(by_type["EXTERNAL"]["count"], 1)
            self.assertEqual(by_type["INTERNAL"]["amount"], Decimal("40.00"))

    def test_manual_export_writes_record_and_report_files(self) -> None:
        with Session(self.engine) as db:
            self._seed(db)
            archive = generate_archive(db, period_type="MONTH", source="MANUAL", created_by="财务录入", year=2026, month=3)
            self.assertIsNotNone(archive)
            self.assertEqual(archive.payment_count, 2)
            self.assertEqual(archive.total_amount, Decimal("140.00"))
            record = load_workbook(BytesIO(archive_file_path(archive, "record").read_bytes()))
            report = load_workbook(BytesIO(archive_file_path(archive, "report").read_bytes()))
            self.assertEqual(record.active.title, "付款记录")
            self.assertEqual(record.active["A2"].value, "PAY-20260305-0001")
            self.assertEqual(record.active["F2"].value, "622200001111")
            self.assertEqual(record.active["I2"].value, "88880001")
            self.assertIn("按付款方", report.sheetnames)
            self.assertIn("按付款类型", report.sheetnames)
            self.assertEqual(report["按付款方"]["A2"].value, "运营主账户")
            self.assertEqual(report["按付款方"]["C2"].value, 140)
            self.assertEqual(report["按付款类型"]["A2"].value, "对外付款")

    def test_auto_export_catches_up_after_the_tenth(self) -> None:
        with Session(self.engine) as db:
            self._seed(db)
            created = ensure_due_monthly_archives(db, today=date(2026, 4, 9))
            self.assertEqual([item.period_key for item in created], ["2026-02"])
            again = ensure_due_monthly_archives(db, today=date(2026, 4, 10))
            self.assertEqual([item.period_key for item in again], ["2026-03"])
            keys = [item.period_key for item in db.scalars(select(PaymentArchive).order_by(PaymentArchive.period_key))]
            self.assertEqual(keys, ["2026-02", "2026-03"])
            self.assertEqual(ensure_due_monthly_archives(db, today=date(2026, 4, 10)), [])


if __name__ == "__main__":
    unittest.main()
