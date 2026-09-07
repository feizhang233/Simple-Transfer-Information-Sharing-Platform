from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from .models import AccountBalanceSnapshot, BankAccount, OperationLog, Payment, Receipt

EXPORT_VERSION = 1
ALLOWED_STATUSES = {"DRAFT", "WAITING_TRANSFER", "WAITING_AUTHORIZATION", "WAITING_PDF", "COMPLETED"}


def _date(value: str | None) -> date | None:
    return date.fromisoformat(value) if value else None


def _datetime(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _datetime_text(value: datetime | None) -> str | None:
    return value.isoformat(timespec="seconds") if value else None


def database_export(db: Session) -> dict[str, Any]:
    accounts = list(db.scalars(select(BankAccount).order_by(BankAccount.id)))
    account_balances = list(db.scalars(select(AccountBalanceSnapshot).order_by(AccountBalanceSnapshot.id)))
    payments = list(
        db.scalars(
            select(Payment)
            .options(selectinload(Payment.logs))
            .order_by(Payment.id)
        ).unique()
    )
    return {
        "format": "payment-platform-database",
        "version": EXPORT_VERSION,
        "exported_at": _datetime_text(datetime.now()),
        "notes": ["包含账户余额快照；不包含用户密码、登录会话与 PDF 文件。"],
        "accounts": [
            {
                "id": item.id,
                "name": item.name,
                "bank_name": item.bank_name,
                "account_no": item.account_no,
                "transfer_keeper": item.transfer_keeper,
                "authorization_keeper": item.authorization_keeper,
                "note": item.note,
                "active": item.active,
                "created_at": _datetime_text(item.created_at),
                "updated_at": _datetime_text(item.updated_at),
            }
            for item in accounts
        ],
        "payments": [
            {
                "id": item.id,
                "business_no": item.business_no,
                "category": item.category,
                "payment_type": item.payment_type,
                "payment_date": item.payment_date.isoformat(),
                "account_id": item.account_id,
                "transfer_in_account_id": item.transfer_in_account_id,
                "source_account_name": item.source_account_name,
                "amount": str(item.amount),
                "purpose": item.purpose,
                "note": item.note,
                "created_by": item.created_by,
                "payee_name": item.payee_name,
                "payee_bank": item.payee_bank,
                "payee_account": item.payee_account,
                "status": item.status,
                "current_handler": item.current_handler,
                "actual_transfer_date": item.actual_transfer_date.isoformat() if item.actual_transfer_date else None,
                "transferrer": item.transferrer,
                "authorization_time": _datetime_text(item.authorization_time),
                "authorizer": item.authorizer,
                "completed_at": _datetime_text(item.completed_at),
                "created_at": _datetime_text(item.created_at),
                "updated_at": _datetime_text(item.updated_at),
            }
            for item in payments
        ],
        "operation_logs": [
            {
                "payment_id": item.id,
                "operator": log.operator,
                "action": log.action,
                "content": log.content,
                "note": log.note,
                "created_at": _datetime_text(log.created_at),
            }
            for item in payments
            for log in item.logs
        ],
        "account_balances": [
            {
                "account_id": item.account_id,
                "snapshot_date": item.snapshot_date.isoformat(),
                "balance": str(item.balance),
                "created_by": item.created_by,
                "updated_by": item.updated_by,
                "created_at": _datetime_text(item.created_at),
                "updated_at": _datetime_text(item.updated_at),
            }
            for item in account_balances
        ],
    }


def import_database(db: Session, data: dict[str, Any]) -> dict[str, int]:
    """覆盖导入金融业务数据；账户、余额快照、付款与操作记录在一个事务中恢复。"""
    if data.get("format") != "payment-platform-database" or data.get("version") != EXPORT_VERSION:
        raise HTTPException(422, "不支持的数据库导入文件")
    accounts = data.get("accounts")
    payments = data.get("payments")
    logs = data.get("operation_logs")
    account_balances = data.get("account_balances", [])
    if not all(isinstance(items, list) for items in (accounts, payments, logs)):
        raise HTTPException(422, "导入文件缺少账户、付款或操作记录")
    if not isinstance(account_balances, list):
        raise HTTPException(422, "导入文件中的账户余额快照格式无效")
    if len({item.get("name") for item in accounts if isinstance(item, dict)}) != len(accounts):
        raise HTTPException(422, "导入文件存在重复账户名称")

    try:
        db.execute(delete(Receipt))
        db.execute(delete(OperationLog))
        db.execute(delete(Payment))
        db.execute(delete(AccountBalanceSnapshot))
        db.execute(delete(BankAccount))
        db.flush()
        # A database export can be restored into the same request/session.
        # Forget deleted ORM objects before SQLite/MySQL reuse their primary keys.
        db.expunge_all()

        account_map: dict[int, int] = {}
        for raw in accounts:
            account = BankAccount(
                name=str(raw["name"]),
                bank_name=str(raw["bank_name"]),
                account_no=str(raw["account_no"]),
                transfer_keeper=str(raw["transfer_keeper"]),
                authorization_keeper=str(raw["authorization_keeper"]),
                note=raw.get("note"),
                active=bool(raw.get("active", True)),
                created_at=_datetime(raw.get("created_at")) or datetime.now(),
                updated_at=_datetime(raw.get("updated_at")) or datetime.now(),
            )
            db.add(account)
            db.flush()
            account_map[int(raw["id"])] = account.id

        balance_keys: set[tuple[int, date]] = set()
        for raw in account_balances:
            source_account_id = int(raw["account_id"])
            account_id = account_map.get(source_account_id)
            if not account_id:
                raise HTTPException(422, "余额快照引用了不存在的账户")
            snapshot_date = _date(raw["snapshot_date"])
            if snapshot_date is None:
                raise HTTPException(422, "余额快照缺少统计日期")
            balance_key = (account_id, snapshot_date)
            if balance_key in balance_keys:
                raise HTTPException(422, "导入文件存在重复的账户余额快照")
            balance_keys.add(balance_key)
            db.add(AccountBalanceSnapshot(
                account_id=account_id,
                snapshot_date=snapshot_date,
                balance=Decimal(str(raw["balance"])),
                created_by=str(raw["created_by"]),
                updated_by=str(raw.get("updated_by") or raw["created_by"]),
                created_at=_datetime(raw.get("created_at")) or datetime.now(),
                updated_at=_datetime(raw.get("updated_at")) or datetime.now(),
            ))

        payment_map: dict[int, Payment] = {}
        for raw in payments:
            category = raw.get("category", "UNCATEGORIZED")
            if category not in {"UNCATEGORIZED", "CONTRACT", "WAGES", "GENERAL", "INTERNAL"}:
                raise HTTPException(422, "不支持的订单分类")
            status = str(raw["status"])
            if status not in ALLOWED_STATUSES:
                raise HTTPException(422, f"不支持的付款状态：{status}")
            source_id = account_map.get(int(raw["account_id"])) if raw.get("account_id") else None
            target_id = account_map.get(int(raw["transfer_in_account_id"])) if raw.get("transfer_in_account_id") else None
            source_account_name = raw.get("source_account_name")
            if not source_account_name and source_id:
                source_account_name = db.get(BankAccount, source_id).name
            if raw["payment_type"] == "INTERNAL" and (not source_id or not target_id):
                raise HTTPException(422, "内部转账引用了不存在的账户")
            if raw["payment_type"] == "EXTERNAL" and not source_account_name:
                raise HTTPException(422, "付款引用了不存在的账户")
            payment = Payment(
                business_no=str(raw["business_no"]),
                category=category,
                payment_type=str(raw["payment_type"]),
                payment_date=_date(raw["payment_date"]),
                account_id=source_id,
                transfer_in_account_id=target_id,
                source_account_name=source_account_name,
                amount=Decimal(str(raw["amount"])),
                purpose=str(raw["purpose"]),
                note=raw.get("note"),
                created_by=str(raw["created_by"]),
                payee_name=raw.get("payee_name"),
                payee_bank=raw.get("payee_bank"),
                payee_account=raw.get("payee_account"),
                status=status,
                current_handler=str(raw["current_handler"]),
                actual_transfer_date=_date(raw.get("actual_transfer_date")),
                transferrer=raw.get("transferrer"),
                authorization_time=_datetime(raw.get("authorization_time")),
                authorizer=raw.get("authorizer"),
                completed_at=_datetime(raw.get("completed_at")),
                created_at=_datetime(raw.get("created_at")) or datetime.now(),
                updated_at=_datetime(raw.get("updated_at")) or datetime.now(),
            )
            db.add(payment)
            db.flush()
            payment_map[int(raw["id"])] = payment

        for raw in logs:
            payment = payment_map.get(int(raw["payment_id"]))
            if not payment:
                raise HTTPException(422, "操作记录引用了不存在的付款")
            db.add(OperationLog(
                payment_id=payment.id,
                operator=str(raw["operator"]),
                action=str(raw["action"]),
                content=str(raw["content"]),
                note=raw.get("note"),
                created_at=_datetime(raw.get("created_at")) or datetime.now(),
            ))
        db.commit()
    except HTTPException:
        db.rollback()
        raise
    except (KeyError, TypeError, ValueError, ArithmeticError) as exc:
        db.rollback()
        raise HTTPException(422, "导入文件格式或字段内容无效") from exc

    return {
        "accounts": len(accounts),
        "account_balances": len(account_balances),
        "payments": len(payments),
        "operation_logs": len(logs),
    }
