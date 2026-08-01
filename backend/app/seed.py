import json
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import BankAccount, OperationLog, Payment

IMPORT_OPERATOR = "FEIZHANG"
IMPORT_TIME = datetime(2026, 8, 1, 15, 31)
DATA_FILE = Path(__file__).with_name("screenshot_transfers.json")


def load_screenshot_transfers() -> list[dict]:
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


def seed_screenshot_transfers(db: Session) -> tuple[int, int]:
    """幂等导入截图中的账户标签和转账记录。"""
    rows = load_screenshot_transfers()
    account_names = list(dict.fromkeys([
        *(row["source"] for row in rows),
        *(row["target"] for row in rows if row["internal"]),
    ]))
    accounts_by_name = {
        account.name: account
        for account in db.scalars(select(BankAccount).where(BankAccount.name.in_(account_names)))
    }

    created_accounts = 0
    for index, name in enumerate(account_names, 1):
        if name in accounts_by_name:
            continue
        account = BankAccount(
            name=name,
            bank_name="历史导入 · 待补充银行信息",
            account_no=f"IMPORTED-{index:04d}",
            transfer_keeper=IMPORT_OPERATOR,
            authorization_keeper=IMPORT_OPERATOR,
            note="根据 2026-08-01 截图导入，待补充真实银行信息",
            active=True,
        )
        db.add(account)
        db.flush()
        accounts_by_name[name] = account
        created_accounts += 1

    created_payments = 0
    for index, row in enumerate(rows, 1):
        payment_date = date.fromisoformat(row["date"])
        business_no = f"PAY-{payment_date:%Y%m%d}-{index:04d}"
        if db.scalar(select(Payment.id).where(Payment.business_no == business_no)):
            continue
        payment = Payment(
            business_no=business_no,
            payment_type="INTERNAL" if row["internal"] else "EXTERNAL",
            payment_date=payment_date,
            account_id=accounts_by_name[row["source"]].id,
            transfer_in_account_id=accounts_by_name[row["target"]].id if row["internal"] else None,
            amount=Decimal(str(row["amount"])),
            purpose=row["purpose"],
            note="来源：2026-08-01 用户截图导入",
            created_by=IMPORT_OPERATOR,
            payee_name=None if row["internal"] else row["target"],
            payee_bank=None if row["internal"] else "待补充",
            payee_account=None if row["internal"] else "待补充",
            status="WAITING_PDF",
            current_handler=IMPORT_OPERATOR,
            actual_transfer_date=payment_date,
            transferrer=IMPORT_OPERATOR,
            created_at=IMPORT_TIME,
            updated_at=IMPORT_TIME,
        )
        payment.logs.append(OperationLog(
            operator=IMPORT_OPERATOR,
            action="IMPORT",
            content="导入历史转账",
            note=f'{row["source"]} → {row["target"]}',
            created_at=IMPORT_TIME,
        ))
        db.add(payment)
        created_payments += 1

    db.commit()
    return created_accounts, created_payments
