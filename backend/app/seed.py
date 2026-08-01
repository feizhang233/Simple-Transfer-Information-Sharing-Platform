import json
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .models import BankAccount, OperationLog, Payment, User

IMPORT_OPERATOR = "FEIZHANG"
IMPORT_TIME = datetime(2026, 8, 1, 15, 31)
DATA_FILE = Path(__file__).with_name("screenshot_transfers.json")
STATUS_RULE_ACTION = "IMPORT_STATUS_RULE_V2"
ACTIVE_USERS = ("FEIZHANG", "大博", "朱姐")
ACCOUNT_ALIASES = {
    "中安佳驿工商": "佳驿工商",
    "中安佳驿农商": "佳驿农商",
    "中安佳驿邮政": "佳驿邮政",
}


def canonical_account_name(name: str) -> str:
    return ACCOUNT_ALIASES.get(name, name)


def merge_account_aliases(db: Session) -> int:
    """合并中安佳驿与佳驿的同银行账户，并迁移所有付款关系。"""
    merged = 0
    for alias_name, canonical_name in ACCOUNT_ALIASES.items():
        alias = db.scalar(select(BankAccount).where(BankAccount.name == alias_name))
        if not alias:
            continue
        canonical = db.scalar(select(BankAccount).where(BankAccount.name == canonical_name))
        if canonical:
            db.execute(update(Payment).where(Payment.account_id == alias.id).values(account_id=canonical.id))
            db.execute(update(Payment).where(Payment.transfer_in_account_id == alias.id).values(transfer_in_account_id=canonical.id))
            db.delete(alias)
        else:
            alias.name = canonical_name
        merged += 1
    if merged:
        db.commit()
    return merged


def sync_users(db: Session) -> None:
    """将简单用户身份收敛为 FEIZHANG、大博和朱姐。"""
    for old_name, new_name in (("陈洁", "大博"), ("李明", "朱姐")):
        old_user = db.scalar(select(User).where(User.name == old_name))
        new_user = db.scalar(select(User).where(User.name == new_name))
        if old_user and not new_user:
            old_user.name = new_name
            old_user.active = True
        elif old_user:
            old_user.active = False
    db.flush()

    for name in ACTIVE_USERS:
        user = db.scalar(select(User).where(User.name == name))
        if not user:
            db.add(User(name=name, active=True))
        else:
            user.active = True
    db.flush()

    for user in db.scalars(select(User)):
        user.active = user.name in ACTIVE_USERS
    db.commit()


def load_screenshot_transfers() -> list[dict]:
    return json.loads(DATA_FILE.read_text(encoding="utf-8"))


def seed_screenshot_transfers(db: Session) -> tuple[int, int]:
    """幂等导入截图中的账户标签和转账记录。"""
    merge_account_aliases(db)
    rows = load_screenshot_transfers()
    account_names = list(dict.fromkeys([
        *(canonical_account_name(row["source"]) for row in rows),
        *(canonical_account_name(row["target"]) for row in rows if row["internal"]),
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
        completed = payment_date < date(2026, 8, 1)
        desired_status = "COMPLETED" if completed else "WAITING_AUTHORIZATION"
        desired_handler = "—" if completed else IMPORT_OPERATOR
        completed_at = datetime.combine(payment_date, datetime.min.time().replace(hour=18)) if completed else None
        existing = db.scalar(select(Payment).where(Payment.business_no == business_no))
        if existing:
            already_migrated = db.scalar(select(OperationLog.id).where(
                OperationLog.payment_id == existing.id,
                OperationLog.action == STATUS_RULE_ACTION,
            ))
            if not already_migrated:
                existing.status = desired_status
                existing.current_handler = desired_handler
                existing.authorization_time = completed_at
                existing.authorizer = IMPORT_OPERATOR if completed else None
                existing.completed_at = completed_at
                existing.logs.append(OperationLog(
                    operator=IMPORT_OPERATOR,
                    action=STATUS_RULE_ACTION,
                    content="更新内部转账与历史完成规则",
                    note="8 月 1 日记录保留待授权，其余截图导入记录设置为完成",
                    created_at=datetime.now(),
                ))
            continue
        payment = Payment(
            business_no=business_no,
            payment_type="INTERNAL" if row["internal"] else "EXTERNAL",
            payment_date=payment_date,
            account_id=accounts_by_name[canonical_account_name(row["source"])].id,
            transfer_in_account_id=accounts_by_name[canonical_account_name(row["target"])].id if row["internal"] else None,
            amount=Decimal(str(row["amount"])),
            purpose=row["purpose"],
            note="来源：2026-08-01 用户截图导入",
            created_by=IMPORT_OPERATOR,
            payee_name=None if row["internal"] else row["target"],
            payee_bank=None if row["internal"] else "待补充",
            payee_account=None if row["internal"] else "待补充",
            status=desired_status,
            current_handler=desired_handler,
            actual_transfer_date=payment_date,
            transferrer=IMPORT_OPERATOR,
            authorization_time=completed_at,
            authorizer=IMPORT_OPERATOR if completed else None,
            completed_at=completed_at,
            created_at=IMPORT_TIME,
            updated_at=IMPORT_TIME,
        )
        payment.logs.append(OperationLog(
            operator=IMPORT_OPERATOR,
            action="IMPORT",
            content="导入历史转账",
            note=f'{canonical_account_name(row["source"])} → {canonical_account_name(row["target"])}',
            created_at=IMPORT_TIME,
        ))
        payment.logs.append(OperationLog(
            operator=IMPORT_OPERATOR,
            action=STATUS_RULE_ACTION,
            content="应用内部转账与历史完成规则",
            note="8 月 1 日记录保留待授权，其余截图导入记录设置为完成",
            created_at=IMPORT_TIME,
        ))
        db.add(payment)
        created_payments += 1

    db.commit()
    return created_accounts, created_payments
