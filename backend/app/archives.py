from __future__ import annotations

import json
import logging
import threading
import uuid
from calendar import monthrange
from datetime import date, datetime, timedelta
from decimal import Decimal
from io import BytesIO
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from .config import get_settings
from .models import BankAccount, Payment, PaymentArchive

logger = logging.getLogger(__name__)

SHANGHAI = ZoneInfo("Asia/Shanghai")
PeriodType = Literal["MONTH", "QUARTER", "YEAR", "CUSTOM"]
ArchiveSource = Literal["AUTO", "MANUAL"]

STATUS_NAMES = {
    "DRAFT": "草稿",
    "WAITING_TRANSFER": "等待转账",
    "WAITING_AUTHORIZATION": "等待授权",
    "WAITING_PDF": "回单处理",
    "COMPLETED": "已完成",
}
TYPE_NAMES = {"EXTERNAL": "对外付款", "INTERNAL": "内部转账"}
HEADER_FONT = Font(bold=True, color="FFFFFF")
HEADER_FILL = PatternFill("solid", fgColor="6750A4")
MONEY_FORMAT = "#,##0.00"

_auto_lock = threading.Lock()


def today_shanghai(now: datetime | None = None) -> date:
    current = now or datetime.now(SHANGHAI)
    if current.tzinfo is None:
        current = current.replace(tzinfo=SHANGHAI)
    return current.astimezone(SHANGHAI).date()


def month_bounds(year: int, month: int) -> tuple[date, date]:
    return date(year, month, 1), date(year, month, monthrange(year, month)[1])


def quarter_bounds(year: int, quarter: int) -> tuple[date, date]:
    if quarter not in {1, 2, 3, 4}:
        raise HTTPException(422, "季度必须是 1 到 4")
    start_month = (quarter - 1) * 3 + 1
    end_month = start_month + 2
    return date(year, start_month, 1), date(year, end_month, monthrange(year, end_month)[1])


def year_bounds(year: int) -> tuple[date, date]:
    return date(year, 1, 1), date(year, 12, 31)


def period_label(period_type: PeriodType, date_from: date, date_to: date, year: int | None = None, month: int | None = None, quarter: int | None = None) -> str:
    if period_type == "MONTH" and year and month:
        return f"{year}年{month}月"
    if period_type == "QUARTER" and year and quarter:
        return f"{year}年第{quarter}季度"
    if period_type == "YEAR" and year:
        return f"{year}年"
    if date_from == date_to:
        return date_from.isoformat()
    return f"{date_from.isoformat()} 至 {date_to.isoformat()}"


def period_key(period_type: PeriodType, date_from: date, date_to: date, year: int | None = None, month: int | None = None, quarter: int | None = None) -> str:
    if period_type == "MONTH" and year and month:
        return f"{year:04d}-{month:02d}"
    if period_type == "QUARTER" and year and quarter:
        return f"{year:04d}-Q{quarter}"
    if period_type == "YEAR" and year:
        return f"{year:04d}"
    return f"{date_from.isoformat()}_{date_to.isoformat()}"


def resolve_period(
    period_type: PeriodType,
    year: int | None = None,
    month: int | None = None,
    quarter: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
) -> tuple[str, str, date, date]:
    if period_type == "MONTH":
        if not year or not month:
            raise HTTPException(422, "按月导出需要选择年份和月份")
        if month < 1 or month > 12:
            raise HTTPException(422, "月份必须是 1 到 12")
        start, end = month_bounds(year, month)
    elif period_type == "QUARTER":
        if not year or not quarter:
            raise HTTPException(422, "按季度导出需要选择年份和季度")
        start, end = quarter_bounds(year, quarter)
    elif period_type == "YEAR":
        if not year:
            raise HTTPException(422, "按年导出需要选择年份")
        start, end = year_bounds(year)
    else:
        if not date_from or not date_to:
            raise HTTPException(422, "自定义区间需要填写开始和结束日期")
        if date_from > date_to:
            raise HTTPException(422, "开始日期不能晚于结束日期")
        start, end = date_from, date_to
    return (
        period_key(period_type, start, end, year, month, quarter),
        period_label(period_type, start, end, year, month, quarter),
        start,
        end,
    )


def last_due_month(today: date) -> tuple[int, int]:
    """每月 10 号起，上一自然月到期应导出。10 号之前，再往前推一个月。"""
    first_of_this_month = today.replace(day=1)
    previous = first_of_this_month - timedelta(days=1)
    if today.day >= 10:
        return previous.year, previous.month
    earlier = previous.replace(day=1) - timedelta(days=1)
    return earlier.year, earlier.month


def iter_months(start: date, end_year: int, end_month: int) -> list[tuple[int, int]]:
    months: list[tuple[int, int]] = []
    year, month = start.year, start.month
    while (year, month) <= (end_year, end_month):
        months.append((year, month))
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return months


def archive_dir() -> Path:
    path = get_settings().upload_dir / "archives"
    path.mkdir(parents=True, exist_ok=True)
    return path


def payer_name(payment: Payment, accounts: dict[int, BankAccount]) -> str:
    if payment.source_account_name:
        return payment.source_account_name
    account = accounts.get(payment.account_id or 0)
    return account.name if account else "未填写付款方"


def recipient_fields(payment: Payment, accounts: dict[int, BankAccount]) -> tuple[str, str, str]:
    if payment.payment_type == "EXTERNAL":
        return payment.payee_name or "", payment.payee_bank or "", payment.payee_account or ""
    target = accounts.get(payment.transfer_in_account_id or 0)
    if not target:
        return "", "", ""
    return target.name, target.bank_name, target.account_no


def source_fields(payment: Payment, accounts: dict[int, BankAccount]) -> tuple[str, str, str]:
    account = accounts.get(payment.account_id or 0)
    name = payment.source_account_name or (account.name if account else "")
    return name, account.bank_name if account else "", account.account_no if account else ""


def load_period_payments(db: Session, date_from: date, date_to: date) -> list[Payment]:
    return list(
        db.scalars(
            select(Payment)
            .options(selectinload(Payment.receipts), selectinload(Payment.account), selectinload(Payment.transfer_in_account))
            .where(Payment.payment_date >= date_from, Payment.payment_date <= date_to)
            .order_by(Payment.payment_date, Payment.id)
        ).unique()
    )


def load_accounts(db: Session) -> dict[int, BankAccount]:
    return {item.id: item for item in db.scalars(select(BankAccount))}


def build_summaries(payments: list[Payment], accounts: dict[int, BankAccount]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    payer_map: dict[str, dict[str, Any]] = {}
    type_map = {
        "EXTERNAL": {"payment_type": "EXTERNAL", "label": "对外付款", "count": 0, "amount": Decimal("0"), "payers": set()},
        "INTERNAL": {"payment_type": "INTERNAL", "label": "内部转账", "count": 0, "amount": Decimal("0"), "payers": set()},
    }
    for payment in payments:
        name = payer_name(payment, accounts)
        bucket = payer_map.setdefault(name, {
            "payer": name,
            "count": 0,
            "amount": Decimal("0"),
            "external_count": 0,
            "external_amount": Decimal("0"),
            "internal_count": 0,
            "internal_amount": Decimal("0"),
        })
        bucket["count"] += 1
        bucket["amount"] += payment.amount
        if payment.payment_type == "EXTERNAL":
            bucket["external_count"] += 1
            bucket["external_amount"] += payment.amount
        else:
            bucket["internal_count"] += 1
            bucket["internal_amount"] += payment.amount
        type_bucket = type_map[payment.payment_type]
        type_bucket["count"] += 1
        type_bucket["amount"] += payment.amount
        type_bucket["payers"].add(name)

    payer_rows = sorted(payer_map.values(), key=lambda item: (-item["amount"], item["payer"]))
    type_rows = []
    for item in type_map.values():
        type_rows.append({
            "payment_type": item["payment_type"],
            "label": item["label"],
            "count": item["count"],
            "amount": item["amount"],
            "payer_count": len(item["payers"]),
        })
    return payer_rows, type_rows


def _decimal_text(value: Decimal) -> str:
    return f"{value:.2f}"


def serialize_summaries(payer_rows: list[dict[str, Any]], type_rows: list[dict[str, Any]]) -> tuple[str, str]:
    payers = [{
        "payer": item["payer"],
        "count": item["count"],
        "amount": _decimal_text(item["amount"]),
        "external_count": item["external_count"],
        "external_amount": _decimal_text(item["external_amount"]),
        "internal_count": item["internal_count"],
        "internal_amount": _decimal_text(item["internal_amount"]),
    } for item in payer_rows]
    types = [{
        "payment_type": item["payment_type"],
        "label": item["label"],
        "count": item["count"],
        "amount": _decimal_text(item["amount"]),
        "payer_count": item["payer_count"],
    } for item in type_rows]
    return json.dumps(payers, ensure_ascii=False), json.dumps(types, ensure_ascii=False)


def parse_json_list(raw: str | None) -> list[dict[str, Any]]:
    if not raw:
        return []
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError:
        return []
    return payload if isinstance(payload, list) else []


def archive_to_out(archive: PaymentArchive):
    from .schemas import ArchiveOut

    return ArchiveOut(
        id=archive.id,
        period_type=archive.period_type,
        period_key=archive.period_key,
        period_label=archive.period_label,
        date_from=archive.date_from,
        date_to=archive.date_to,
        source=archive.source,
        created_by=archive.created_by,
        payment_count=archive.payment_count,
        total_amount=archive.total_amount,
        record_filename=archive.record_filename,
        record_size_bytes=archive.record_size_bytes,
        report_filename=archive.report_filename,
        report_size_bytes=archive.report_size_bytes,
        payer_summary=parse_json_list(archive.payer_summary),
        type_summary=parse_json_list(archive.type_summary),
        created_at=archive.created_at,
        updated_at=archive.updated_at,
    )


def _write_header(sheet: Worksheet, headers: list[str]) -> None:
    sheet.append(headers)
    for cell in sheet[1]:
        cell.font = HEADER_FONT
        cell.fill = HEADER_FILL
        cell.alignment = Alignment(vertical="center")


def _set_widths(sheet: Worksheet, widths: list[int]) -> None:
    for index, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(index)].width = width


def build_record_workbook(payments: list[Payment], accounts: dict[int, BankAccount], label: str) -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "付款记录"
    _write_header(sheet, [
        "业务编号", "付款类型", "付款日期", "付款方", "付款银行", "付款账号",
        "收款方或转入账户", "收款银行", "收款账号", "金额", "付款用途", "备注",
        "当前状态", "录入人", "转账人", "授权人", "创建时间", "完成时间",
    ])
    for payment in payments:
        source_name, source_bank, source_account = source_fields(payment, accounts)
        recipient_name, recipient_bank, recipient_account = recipient_fields(payment, accounts)
        sheet.append([
            payment.business_no,
            TYPE_NAMES.get(payment.payment_type, payment.payment_type),
            payment.payment_date,
            source_name,
            source_bank,
            source_account,
            recipient_name,
            recipient_bank,
            recipient_account,
            float(payment.amount),
            payment.purpose,
            payment.note or "",
            STATUS_NAMES.get(payment.status, payment.status),
            payment.created_by,
            payment.transferrer or "",
            payment.authorizer or "",
            payment.created_at,
            payment.completed_at,
        ])
    for row in sheet.iter_rows(min_row=2):
        row[2].number_format = "yyyy-mm-dd"
        row[9].number_format = MONEY_FORMAT
        row[16].number_format = "yyyy-mm-dd hh:mm"
        row[17].number_format = "yyyy-mm-dd hh:mm"
    _set_widths(sheet, [22, 12, 13, 20, 22, 22, 22, 22, 22, 14, 28, 22, 12, 11, 11, 11, 20, 20])
    sheet.auto_filter.ref = f"A1:R{max(1, len(payments) + 1)}"
    sheet.freeze_panes = "A2"
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def build_report_workbook(
    payments: list[Payment],
    payer_rows: list[dict[str, Any]],
    type_rows: list[dict[str, Any]],
    label: str,
    date_from: date,
    date_to: date,
) -> bytes:
    workbook = Workbook()

    summary = workbook.active
    summary.title = "汇总"
    _write_header(summary, ["项目", "内容"])
    total = sum((item.amount for item in payments), Decimal("0"))
    external = [item for item in payments if item.payment_type == "EXTERNAL"]
    internal = [item for item in payments if item.payment_type == "INTERNAL"]
    summary.append(["报告名称", f"{label}支付报告"])
    summary.append(["统计区间", f"{date_from.isoformat()} 至 {date_to.isoformat()}"])
    summary.append(["付款笔数", len(payments)])
    summary.append(["合计金额", float(total)])
    summary.append(["对外付款笔数", len(external)])
    summary.append(["对外付款金额", float(sum((item.amount for item in external), Decimal("0")))])
    summary.append(["内部转账笔数", len(internal)])
    summary.append(["内部转账金额", float(sum((item.amount for item in internal), Decimal("0")))])
    summary.append(["付款方数量", len(payer_rows)])
    for row in summary.iter_rows(min_row=5, max_row=9, min_col=2, max_col=2):
        if isinstance(row[0].value, float):
            row[0].number_format = MONEY_FORMAT
    _set_widths(summary, [18, 36])

    payer_sheet = workbook.create_sheet("按付款方")
    _write_header(payer_sheet, ["付款方", "笔数", "合计金额", "对外付款笔数", "对外付款金额", "内部转账笔数", "内部转账金额"])
    for item in payer_rows:
        payer_sheet.append([
            item["payer"], item["count"], float(item["amount"]),
            item["external_count"], float(item["external_amount"]),
            item["internal_count"], float(item["internal_amount"]),
        ])
    for row in payer_sheet.iter_rows(min_row=2):
        row[2].number_format = MONEY_FORMAT
        row[4].number_format = MONEY_FORMAT
        row[6].number_format = MONEY_FORMAT
    _set_widths(payer_sheet, [24, 10, 16, 16, 16, 16, 16])
    payer_sheet.auto_filter.ref = f"A1:G{max(1, len(payer_rows) + 1)}"
    payer_sheet.freeze_panes = "A2"

    type_sheet = workbook.create_sheet("按付款类型")
    _write_header(type_sheet, ["付款类型", "笔数", "合计金额", "涉及付款方数"])
    for item in type_rows:
        type_sheet.append([item["label"], item["count"], float(item["amount"]), item["payer_count"]])
    for row in type_sheet.iter_rows(min_row=2):
        row[2].number_format = MONEY_FORMAT
    _set_widths(type_sheet, [16, 10, 16, 16])
    type_sheet.freeze_panes = "A2"

    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def _safe_filename(name: str) -> str:
    return "".join(char if char.isalnum() or char in {"-", "_", "."} else "_" for char in name)


def _write_bytes(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(payload)


def generate_archive(
    db: Session,
    *,
    period_type: PeriodType,
    source: ArchiveSource,
    created_by: str,
    year: int | None = None,
    month: int | None = None,
    quarter: int | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    allow_empty: bool = False,
) -> PaymentArchive | None:
    key, label, start, end = resolve_period(period_type, year, month, quarter, date_from, date_to)
    payments = load_period_payments(db, start, end)
    if not payments and not allow_empty:
        if source == "AUTO":
            return None
        raise HTTPException(409, f"{label}没有付款记录，无法生成归档")

    accounts = load_accounts(db)
    payer_rows, type_rows = build_summaries(payments, accounts)
    record_bytes = build_record_workbook(payments, accounts, label)
    report_bytes = build_report_workbook(payments, payer_rows, type_rows, label, start, end)
    payer_json, type_json = serialize_summaries(payer_rows, type_rows)
    total = sum((item.amount for item in payments), Decimal("0"))

    existing = db.scalar(
        select(PaymentArchive).where(
            PaymentArchive.period_type == period_type,
            PaymentArchive.period_key == key,
            PaymentArchive.source == source,
        )
    )
    stored_prefix = existing.stored_prefix if existing else uuid.uuid4().hex
    record_name = f"{stored_prefix}_record.xlsx"
    report_name = f"{stored_prefix}_report.xlsx"
    _write_bytes(archive_dir() / record_name, record_bytes)
    _write_bytes(archive_dir() / report_name, report_bytes)

    if existing:
        archive = existing
    else:
        archive = PaymentArchive(period_type=period_type, period_key=key, source=source, stored_prefix=stored_prefix)
        db.add(archive)

    archive.period_label = label
    archive.date_from = start
    archive.date_to = end
    archive.created_by = created_by
    archive.payment_count = len(payments)
    archive.total_amount = total
    archive.record_filename = f"付款记录_{label}.xlsx"
    archive.record_stored_name = record_name
    archive.record_size_bytes = len(record_bytes)
    archive.report_filename = f"月度支付报告_{label}.xlsx"
    archive.report_stored_name = report_name
    archive.report_size_bytes = len(report_bytes)
    archive.payer_summary = payer_json
    archive.type_summary = type_json
    archive.updated_at = datetime.now()
    db.commit()
    db.refresh(archive)
    return archive


def ensure_due_monthly_archives(db: Session, today: date | None = None) -> list[PaymentArchive]:
    """补齐所有已到期（次月 10 号及之后）且尚无自动归档的月份。"""
    with _auto_lock:
        current = today or today_shanghai()
        due_year, due_month = last_due_month(current)
        earliest = db.scalar(select(func.min(Payment.payment_date)))
        if earliest is None:
            return []
        created: list[PaymentArchive] = []
        for year, month in iter_months(earliest, due_year, due_month):
            key = f"{year:04d}-{month:02d}"
            exists = db.scalar(
                select(PaymentArchive.id).where(
                    PaymentArchive.period_type == "MONTH",
                    PaymentArchive.period_key == key,
                    PaymentArchive.source == "AUTO",
                )
            )
            if exists:
                continue
            archive = generate_archive(
                db,
                period_type="MONTH",
                source="AUTO",
                created_by="系统",
                year=year,
                month=month,
            )
            if archive:
                created.append(archive)
                logger.info("已自动导出 %s 月度归档", archive.period_label)
        return created


def list_archives(db: Session) -> list[PaymentArchive]:
    ensure_due_monthly_archives(db)
    return list(db.scalars(select(PaymentArchive).order_by(PaymentArchive.date_from.desc(), PaymentArchive.id.desc())))


def archive_or_404(db: Session, archive_id: int) -> PaymentArchive:
    archive = db.get(PaymentArchive, archive_id)
    if not archive:
        raise HTTPException(404, "归档不存在")
    return archive


def archive_file_path(archive: PaymentArchive, kind: Literal["record", "report"]) -> Path:
    name = archive.record_stored_name if kind == "record" else archive.report_stored_name
    path = archive_dir() / name
    if not path.exists():
        raise HTTPException(404, "归档文件不存在，请重新生成")
    return path


def download_headers(filename: str) -> dict[str, str]:
    ascii_name = _safe_filename(filename) or "archive.xlsx"
    return {
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename)}",
    }


def start_archive_scheduler() -> None:
    thread = threading.Thread(target=_archive_loop, name="monthly-archive", daemon=True)
    thread.start()


def _archive_loop() -> None:
    from .database import SessionLocal

    while True:
        try:
            with SessionLocal() as db:
                ensure_due_monthly_archives(db)
        except Exception:
            logger.exception("自动导出月度归档失败")
        threading.Event().wait(3600)
