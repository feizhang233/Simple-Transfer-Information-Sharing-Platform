from __future__ import annotations

import json
import logging
import uuid
from datetime import date, datetime
from decimal import Decimal
from io import BytesIO
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from pydantic import ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload, noload

from .archives import (
    archive_file_path,
    archive_or_404,
    archive_to_out,
    download_headers,
    generate_archive,
    list_archives,
    start_archive_scheduler,
)
from .config import get_settings
from .database import Base, SessionLocal, engine, get_db
from .database_io import database_export, import_database
from .migrations import migrate_legacy_user_schema, migrate_payment_flexibility_schema, migrate_payment_category_schema
from .models import AccountBalanceSnapshot, BankAccount, OperationLog, Payment, Receipt, User
from .schemas import (
    AccountCreate,
    AccountBalanceBatchUpdate,
    AccountBalanceDateSummary,
    AccountBalanceOut,
    AccountOut,
    AccountUpdate,
    ArchiveCreate,
    ArchiveOut,
    CompleteAction,
    LoginRequest,
    PaymentCreate,
    PaymentOut,
    PaymentSummaryOut,
    PaymentCategory,
    PaymentCategoryUpdate,
    PaymentPage,
    OperationLogOut,
    PaymentUpdate,
    ProfileResult,
    ProfileUpdate,
    RepeatPaymentAction,
    ReturnAction,
    SessionOut,
    UserOut,
    WorkflowAction,
)
from .payment_numbers import next_business_number
from .seed import ensure_transfer_user, sync_users
from .security import (
    CurrentUser,
    ROLE_ADMIN,
    ROLE_DRAFTER,
    ROLE_ORDER_CREATOR,
    ROLE_REVIEWER,
    ReadyUser,
    can_edit_payment_record,
    create_session,
    hash_password,
    has_role,
    require_roles,
    revoke_user_sessions,
    verify_password,
)
from .workflow import previous_status

settings = get_settings()
logger = logging.getLogger(__name__)
app = FastAPI(title=settings.app_name, version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def startup() -> None:
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    Base.metadata.create_all(bind=engine)
    migrate_legacy_user_schema(engine)
    migrate_payment_flexibility_schema(engine)
    migrate_payment_category_schema(engine)
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        sync_users(db, settings.initial_user_password)
        ensure_transfer_user(db)
        try:
            from .archives import ensure_due_monthly_archives

            ensure_due_monthly_archives(db)
        except Exception:
            logger.exception("启动时补齐月度归档失败")
    start_archive_scheduler()


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


def account_or_404(db: Session, account_id: int) -> BankAccount:
    account = db.get(BankAccount, account_id)
    if not account:
        raise HTTPException(404, "银行账户不存在")
    return account


def validate_payment_accounts(db: Session, payload: PaymentCreate | PaymentUpdate) -> None:
    """内部转账必须关联平台账户；对外付款允许自由填写付款账户。"""
    if payload.account_id:
        account = account_or_404(db, payload.account_id)
        if not account.active:
            raise HTTPException(409, "付款账户已停用")
    if payload.transfer_in_account_id:
        target = account_or_404(db, payload.transfer_in_account_id)
        if not target.active:
            raise HTTPException(409, "转入账户已停用")


def payment_or_404(db: Session, payment_id: int) -> Payment:
    payment = db.scalar(
        select(Payment)
        .options(selectinload(Payment.receipts), selectinload(Payment.logs))
        .where(Payment.id == payment_id)
    )
    if not payment:
        raise HTTPException(404, "付款记录不存在")
    return payment


def audit(payment: Payment, operator: str, action: str, content: str, note: str | None = None) -> None:
    payment.logs.append(OperationLog(operator=operator, action=action, content=content, note=note))


def visible_receipts(payment: Payment) -> list[Receipt]:
    return [receipt for receipt in payment.receipts if not receipt.deleted]


def user_name_for_role(db: Session, role: str) -> str:
    user = db.scalar(select(User).where(User.role == role, User.active.is_(True)).order_by(User.id))
    if user:
        return user.name
    admin = db.scalar(select(User).where(User.role == ROLE_ADMIN, User.active.is_(True)).order_by(User.id))
    return admin.name if admin else "待分配"


def transfer_handler_name(db: Session, payment: Payment) -> str:
    """待转账处理人：优先付款账户的转账盾保管人（生产中为大博），否则订单创建人角色。"""
    account = payment.account
    if account is None and payment.account_id:
        account = db.get(BankAccount, payment.account_id)
    keeper_name = (account.transfer_keeper if account else None) or ""
    keeper_name = keeper_name.strip()
    if keeper_name:
        keeper = db.scalar(select(User).where(User.name == keeper_name, User.active.is_(True)))
        if keeper:
            return keeper.name
        return keeper_name
    return user_name_for_role(db, ROLE_ORDER_CREATOR)


def can_confirm_transfer(user: User, payment: Payment, db: Session | None = None) -> bool:
    """确认转账：管理员、订单创建人角色（大博），或账户转账盾保管人。"""
    if has_role(user, ROLE_ORDER_CREATOR):
        return True
    account = getattr(payment, "account", None)
    if account is None and db is not None and getattr(payment, "account_id", None):
        account = db.get(BankAccount, payment.account_id)
    keeper = (getattr(account, "transfer_keeper", None) if account else None) or ""
    return bool(str(keeper).strip() and user.name == str(keeper).strip())


@app.post("/api/auth/login", response_model=SessionOut)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.username == payload.username, User.active.is_(True)))
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "用户名或密码错误")
    token = create_session(db, user)
    db.commit()
    return SessionOut(access_token=token, user=user)


@app.post("/api/auth/logout", status_code=204)
def logout(current_user: CurrentUser, db: Session = Depends(get_db)):
    revoke_user_sessions(db, current_user.id)
    db.commit()


@app.get("/api/auth/me", response_model=UserOut)
def current_profile(current_user: CurrentUser) -> User:
    return current_user


@app.patch("/api/auth/me", response_model=ProfileResult)
def update_profile(payload: ProfileUpdate, current_user: CurrentUser, db: Session = Depends(get_db)):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(400, "当前密码不正确")
    if current_user.must_change_password and not payload.new_password:
        raise HTTPException(400, "首次登录必须设置新密码")
    if payload.username and payload.username != current_user.username:
        if db.scalar(select(User.id).where(User.username == payload.username, User.id != current_user.id)):
            raise HTTPException(409, "用户名已被使用")
        current_user.username = payload.username
    if payload.name and payload.name != current_user.name:
        if db.scalar(select(User.id).where(User.name == payload.name, User.id != current_user.id)):
            raise HTTPException(409, "显示名称已被使用")
        current_user.name = payload.name
    access_token = None
    if payload.new_password:
        current_user.password_hash = hash_password(payload.new_password)
        current_user.must_change_password = False
        revoke_user_sessions(db, current_user.id)
        access_token = create_session(db, current_user)
    db.commit()
    return ProfileResult(user=current_user, access_token=access_token)


@app.get("/api/users", response_model=list[UserOut])
def list_users(current_user: ReadyUser, db: Session = Depends(get_db)) -> list[User]:
    return list(db.scalars(select(User).where(User.active.is_(True)).order_by(User.id)))


@app.get("/api/accounts", response_model=list[AccountOut])
def list_accounts(current_user: ReadyUser, include_inactive: bool = True, db: Session = Depends(get_db)):
    query = select(BankAccount).order_by(BankAccount.active.desc(), BankAccount.id)
    if not include_inactive:
        query = query.where(BankAccount.active.is_(True))
    return list(db.scalars(query))


@app.post("/api/accounts", response_model=AccountOut, status_code=201)
def create_account(payload: AccountCreate, current_user: User = Depends(require_roles(ROLE_REVIEWER)), db: Session = Depends(get_db)):
    account = BankAccount(**payload.model_dump())
    db.add(account)
    db.commit()
    db.refresh(account)
    return account


@app.put("/api/accounts/{account_id}", response_model=AccountOut)
def update_account(account_id: int, payload: AccountUpdate, current_user: User = Depends(require_roles(ROLE_REVIEWER)), db: Session = Depends(get_db)):
    account = account_or_404(db, account_id)
    for key, value in payload.model_dump().items():
        setattr(account, key, value)
    db.commit()
    db.refresh(account)
    return account


@app.delete("/api/accounts/{account_id}", status_code=204)
def delete_account(account_id: int, current_user: User = Depends(require_roles(ROLE_REVIEWER)), db: Session = Depends(get_db)):
    account = account_or_404(db, account_id)
    used = db.scalar(select(func.count(Payment.id)).where(or_(Payment.account_id == account_id, Payment.transfer_in_account_id == account_id)))
    if used:
        raise HTTPException(409, "账户已被付款记录使用，请改为停用")
    balance_records = db.scalar(select(func.count(AccountBalanceSnapshot.id)).where(AccountBalanceSnapshot.account_id == account_id))
    if balance_records:
        raise HTTPException(409, "账户已有余额快照，请改为停用以保留历史记录")
    db.delete(account)
    db.commit()


@app.get("/api/account-balances/dates", response_model=list[AccountBalanceDateSummary])
def list_account_balance_dates(
    current_user: ReadyUser,
    limit: int = 12,
    db: Session = Depends(get_db),
):
    safe_limit = max(1, min(limit, 36))
    rows = db.execute(
        select(
            AccountBalanceSnapshot.snapshot_date,
            func.count(AccountBalanceSnapshot.id),
            func.sum(AccountBalanceSnapshot.balance),
            func.max(AccountBalanceSnapshot.updated_at),
        )
        .group_by(AccountBalanceSnapshot.snapshot_date)
        .order_by(AccountBalanceSnapshot.snapshot_date.desc())
        .limit(safe_limit)
    ).all()
    return [
        AccountBalanceDateSummary(
            snapshot_date=snapshot_date,
            recorded_count=int(recorded_count),
            total_balance=total_balance or Decimal("0"),
            updated_at=updated_at,
        )
        for snapshot_date, recorded_count, total_balance, updated_at in rows
    ]


@app.get("/api/account-balances", response_model=list[AccountBalanceOut])
def list_account_balances(
    snapshot_date: date,
    current_user: ReadyUser,
    db: Session = Depends(get_db),
):
    return list(db.scalars(
        select(AccountBalanceSnapshot)
        .where(AccountBalanceSnapshot.snapshot_date == snapshot_date)
        .order_by(AccountBalanceSnapshot.account_id)
    ))


@app.put("/api/account-balances/{snapshot_date}", response_model=list[AccountBalanceOut])
def update_account_balances(
    snapshot_date: date,
    payload: AccountBalanceBatchUpdate,
    current_user: ReadyUser,
    db: Session = Depends(get_db),
):
    if snapshot_date > date.today():
        raise HTTPException(422, "统计日期不能晚于今天")

    account_ids = [item.account_id for item in payload.balances]
    accounts = {
        item.id: item
        for item in db.scalars(select(BankAccount).where(BankAccount.id.in_(account_ids)))
    }
    missing_ids = [account_id for account_id in account_ids if account_id not in accounts]
    if missing_ids:
        raise HTTPException(404, f"银行账户不存在：{missing_ids[0]}")

    existing = {
        item.account_id: item
        for item in db.scalars(
            select(AccountBalanceSnapshot).where(
                AccountBalanceSnapshot.snapshot_date == snapshot_date,
                AccountBalanceSnapshot.account_id.in_(account_ids),
            )
        )
    }

    for item in payload.balances:
        record = existing.get(item.account_id)
        if not accounts[item.account_id].active and record is None:
            raise HTTPException(409, f"账户“{accounts[item.account_id].name}”已停用，不能新增余额快照")
        if record is not None and (
            item.expected_updated_at is None
            or record.updated_at != item.expected_updated_at.replace(tzinfo=None)
        ):
            raise HTTPException(409, f"账户“{accounts[item.account_id].name}”的余额已被他人更新，请刷新后重试")

    now = datetime.now()
    for item in payload.balances:
        record = existing.get(item.account_id)
        if record is None:
            record = AccountBalanceSnapshot(
                account_id=item.account_id,
                snapshot_date=snapshot_date,
                balance=item.balance,
                created_by=current_user.name,
                updated_by=current_user.name,
                created_at=now,
                updated_at=now,
            )
            db.add(record)
        else:
            record.balance = item.balance
            record.updated_by = current_user.name
            record.updated_at = now

    db.commit()
    return list(db.scalars(
        select(AccountBalanceSnapshot)
        .where(AccountBalanceSnapshot.snapshot_date == snapshot_date)
        .order_by(AccountBalanceSnapshot.account_id)
    ))


def _text_tokens(value: str | None) -> list[str]:
    """Split free-text filters into non-empty tokens for multi-keyword fuzzy match."""
    if not value:
        return []
    return [token for token in value.strip().split() if token]


def _payment_text_match(token: str):
    """OR across searchable payment text fields (fuzzy partial match)."""
    like = "%" + token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    return or_(
        Payment.business_no.ilike(like, escape="\\"),
        Payment.purpose.ilike(like, escape="\\"),
        Payment.note.ilike(like, escape="\\"),
        Payment.payee_name.ilike(like, escape="\\"),
        Payment.payee_bank.ilike(like, escape="\\"),
        Payment.payee_account.ilike(like, escape="\\"),
        Payment.source_account_name.ilike(like, escape="\\"),
        Payment.created_by.ilike(like, escape="\\"),
        Payment.transferrer.ilike(like, escape="\\"),
        Payment.authorizer.ilike(like, escape="\\"),
        Payment.current_handler.ilike(like, escape="\\"),
        Payment.account.has(BankAccount.name.ilike(like, escape="\\")),
        Payment.transfer_in_account.has(BankAccount.name.ilike(like, escape="\\")),
    )


def filtered_payment_query(
    *, status: str | None, payment_type: str | None, account_id: int | None,
    payee: str | None, company: str | None, date_from: date | None, date_to: date | None,
    created_from: datetime | None, created_to: datetime | None, keyword: str | None,
    category: str | None = None, include_details: bool = True,
):
    query = select(Payment).order_by(Payment.created_at.desc(), Payment.id.desc())
    query = query.options(selectinload(Payment.receipts), selectinload(Payment.logs)) if include_details else query.options(noload(Payment.receipts), noload(Payment.logs))
    if category:
        query = query.where(Payment.category == category)
    if status == "PENDING":
        query = query.where(Payment.status != "COMPLETED")
    elif status:
        query = query.where(Payment.status == status)
    if payment_type:
        query = query.where(Payment.payment_type == payment_type)
    if account_id:
        query = query.where(Payment.account_id == account_id)
    for token in _text_tokens(payee):
        like = "%" + token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        query = query.where(or_(Payment.payee_name.ilike(like, escape="\\"), Payment.payee_bank.ilike(like, escape="\\"), Payment.payee_account.ilike(like, escape="\\"), Payment.transfer_in_account.has(BankAccount.name.ilike(like, escape="\\"))))
    for token in _text_tokens(company):
        like = "%" + token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        query = query.where(or_(
            Payment.payee_name.ilike(like, escape="\\"),
            Payment.source_account_name.ilike(like, escape="\\"),
            Payment.account.has(BankAccount.name.ilike(like, escape="\\")),
            Payment.transfer_in_account.has(BankAccount.name.ilike(like, escape="\\")),
        ))
    if date_from:
        query = query.where(Payment.payment_date >= date_from)
    if date_to:
        query = query.where(Payment.payment_date <= date_to)
    if created_from:
        query = query.where(Payment.created_at >= created_from)
    if created_to:
        query = query.where(Payment.created_at <= created_to)
    for token in _text_tokens(keyword):
        query = query.where(_payment_text_match(token))
    return query


@app.get("/api/payments/export.xlsx")
def export_payments(
    current_user: ReadyUser,
    status: str | None = None, payment_type: str | None = None, account_id: int | None = None,
    payee: str | None = None, company: str | None = None, date_from: date | None = None, date_to: date | None = None,
    created_from: datetime | None = None, created_to: datetime | None = None, keyword: str | None = None,
    category: PaymentCategory | None = None,
    db: Session = Depends(get_db),
):
    payments = list(db.scalars(filtered_payment_query(status=status, payment_type=payment_type, account_id=account_id, payee=payee, company=company, date_from=date_from, date_to=date_to, created_from=created_from, created_to=created_to, keyword=keyword, category=category)).unique())
    accounts = {item.id: item for item in db.scalars(select(BankAccount))}
    status_names = {"DRAFT": "草稿", "WAITING_TRANSFER": "等待转账", "WAITING_AUTHORIZATION": "等待授权", "WAITING_PDF": "回单处理", "COMPLETED": "已完成"}
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "付款记录"
    headers = ["业务编号", "付款类型", "付款日期", "付款账户", "收款方或转入账户", "金额", "付款用途", "当前状态", "录入人", "转账人", "授权人", "创建时间", "完成时间", "PDF 文件名", "订单分类"]
    sheet.append(headers)
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="6750A4")
    for item in payments:
        recipient = item.payee_name if item.payment_type == "EXTERNAL" else accounts.get(item.transfer_in_account_id).name if accounts.get(item.transfer_in_account_id) else ""
        sheet.append([
            item.business_no, "对外付款" if item.payment_type == "EXTERNAL" else "内部转账", item.payment_date,
            item.source_account_name or (accounts.get(item.account_id).name if accounts.get(item.account_id) else ""), recipient, float(item.amount), item.purpose,
            status_names[item.status], item.created_by, item.transferrer or "", item.authorizer or "", item.created_at, item.completed_at,
            "；".join(receipt.original_filename for receipt in visible_receipts(item)),
            {"UNCATEGORIZED": "未分类", "CONTRACT": "承包费", "WAGES": "工资", "GENERAL": "一般开支", "INTERNAL": "对内转账"}[item.category],
        ])
    for row in sheet.iter_rows(min_row=2):
        row[2].number_format = "yyyy-mm-dd"
        row[5].number_format = '#,##0.00'
        row[11].number_format = "yyyy-mm-dd hh:mm"
        row[12].number_format = "yyyy-mm-dd hh:mm"
    widths = [22, 12, 13, 20, 28, 16, 32, 18, 11, 11, 11, 20, 20, 38]
    for index, width in enumerate(widths, 1):
        sheet.column_dimensions[get_column_letter(index)].width = width
    output = BytesIO()
    workbook.save(output)
    output.seek(0)
    filename = f"payments_{date.today().isoformat()}.xlsx"
    return StreamingResponse(output, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@app.get("/api/payments/summary")
def payment_summaries(current_user: ReadyUser, db: Session = Depends(get_db)):
    """Lightweight workspace index; never fetch every receipt or audit history."""
    records = list(db.scalars(select(Payment).order_by(Payment.created_at.desc(), Payment.id.desc())))
    recent_logs: dict[int, list] = {}
    for log in db.scalars(select(OperationLog).order_by(OperationLog.created_at.desc(), OperationLog.id.desc()).limit(20)):
        recent_logs.setdefault(log.payment_id, []).append(OperationLogOut.model_validate(log).model_dump(mode="json"))
    return [{**PaymentSummaryOut.model_validate(item).model_dump(mode="json"), "logs": recent_logs.get(item.id, [])} for item in records]


@app.get("/api/payments/page", response_model=PaymentPage)
def paged_payments(
    current_user: ReadyUser,
    status: str | None = None, payment_type: str | None = None, account_id: int | None = None,
    payee: str | None = None, company: str | None = None, date_from: date | None = None, date_to: date | None = None,
    keyword: str | None = None, category: PaymentCategory | None = None,
    page: int = Query(default=1, ge=1), page_size: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(get_db),
):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, "开始日期不能晚于结束日期")
    query = filtered_payment_query(status=status, payment_type=payment_type, account_id=account_id,
        payee=payee, company=company, date_from=date_from, date_to=date_to,
        created_from=None, created_to=None, keyword=keyword, category=category, include_details=False)
    filtered = query.order_by(None).subquery()
    total, total_amount = db.execute(select(func.count(), func.coalesce(func.sum(filtered.c.amount), 0)).select_from(filtered)).one()
    page = min(page, max(1, (total + page_size - 1) // page_size))
    return {"items": list(db.scalars(query.limit(page_size).offset((page - 1) * page_size))),
            "total": total, "total_amount": total_amount, "page": page, "page_size": page_size}


@app.get("/api/payments", response_model=list[PaymentOut])
def list_payments(
    current_user: ReadyUser,
    status: str | None = None, payment_type: str | None = None, account_id: int | None = None,
    payee: str | None = None, company: str | None = None, date_from: date | None = None, date_to: date | None = None,
    created_from: datetime | None = None, created_to: datetime | None = None, keyword: str | None = None,
    db: Session = Depends(get_db),
):
    return list(db.scalars(filtered_payment_query(status=status, payment_type=payment_type, account_id=account_id, payee=payee, company=company, date_from=date_from, date_to=date_to, created_from=created_from, created_to=created_to, keyword=keyword)).unique())


def persist_draft_payment(
    db: Session,
    payload: PaymentCreate,
    current_user: User,
    *,
    content: str,
    note: str | None,
) -> Payment:
    """Create a DRAFT payment from validated business fields. Does not copy receipts or workflow state."""
    validate_payment_accounts(db, payload)
    payment = Payment(
        **payload.model_dump(exclude={"repeated_from_id"}),
        created_by=current_user.name,
        status="DRAFT",
        current_handler=current_user.name,
    )
    db.add(payment)
    db.flush()
    payment.business_no = next_business_number(db)
    audit(payment, current_user.name, "CREATE_DRAFT", content, note)
    db.commit()
    return payment_or_404(db, payment.id)


def payment_create_from_source(source: Payment, payment_date: date) -> PaymentCreate:
    """Copy business settings from an existing payment into a new create payload."""
    try:
        return PaymentCreate(
            payment_type=source.payment_type,  # type: ignore[arg-type]
            category=source.category,
            payment_date=payment_date,
            account_id=source.account_id,
            transfer_in_account_id=source.transfer_in_account_id if source.payment_type == "INTERNAL" else None,
            source_account_name=source.source_account_name,
            amount=source.amount,
            purpose=source.purpose,
            note=source.note,
            payee_name=source.payee_name if source.payment_type == "EXTERNAL" else None,
            payee_bank=source.payee_bank if source.payment_type == "EXTERNAL" else None,
            payee_account=source.payee_account if source.payment_type == "EXTERNAL" else None,
            repeated_from_id=source.id,
        )
    except ValidationError as exc:
        raise HTTPException(409, "原订单资料不完整，无法直接重复") from exc


@app.post("/api/payments", response_model=PaymentOut, status_code=201)
def create_payment(payload: PaymentCreate, current_user: ReadyUser, db: Session = Depends(get_db)):
    content = "创建付款草稿"
    note = "等待订单创建"
    if payload.repeated_from_id:
        source = payment_or_404(db, payload.repeated_from_id)
        content = "根据历史订单创建草稿"
        note = f"重复自 {source.business_no}"
    return persist_draft_payment(db, payload, current_user, content=content, note=note)


@app.post("/api/payments/{payment_id}/repeat", response_model=PaymentOut, status_code=201)
def repeat_payment(payment_id: int, payload: RepeatPaymentAction, current_user: ReadyUser, db: Session = Depends(get_db)):
    source = payment_or_404(db, payment_id)
    create_payload = payment_create_from_source(source, payload.payment_date or date.today())
    note = f"重复自 {source.business_no}"
    if payload.note:
        note = f"{note}；{payload.note}"
    return persist_draft_payment(db, create_payload, current_user, content="根据历史订单创建草稿", note=note)


@app.get("/api/payments/{payment_id}", response_model=PaymentOut)
def get_payment(payment_id: int, current_user: ReadyUser, db: Session = Depends(get_db)):
    return payment_or_404(db, payment_id)


@app.patch("/api/payments/{payment_id}/category", response_model=PaymentSummaryOut)
def update_payment_category(payment_id: int, payload: PaymentCategoryUpdate, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = db.scalar(select(Payment).where(Payment.id == payment_id).with_for_update())
    if payment is None:
        raise HTTPException(404, "付款记录不存在")
    if not can_edit_payment_record(current_user, payment.status):
        raise HTTPException(403, "已完成的付款仅 FEIZHANG 可以编辑")
    if payment.updated_at != payload.expected_updated_at.replace(tzinfo=None):
        raise HTTPException(409, "订单已被他人修改，请刷新后重新分类")
    if payment.category != payload.category:
        previous = payment.category
        payment.category = payload.category
        payment.updated_at = datetime.now()
        audit(payment, current_user.name, "CHANGE_CATEGORY", f"调整订单分类：{previous} → {payload.category}")
        db.commit()
    return payment


@app.put("/api/payments/{payment_id}", response_model=PaymentOut)
def update_payment(payment_id: int, payload: PaymentUpdate, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if not can_edit_payment_record(current_user, payment.status):
        raise HTTPException(403, "已完成的付款仅 FEIZHANG 可以编辑")
    validate_payment_accounts(db, payload)
    previous = payment.status
    values = payload.model_dump(exclude={"change_note", "status"})
    if "category" not in payload.model_fields_set:
        values.pop("category", None)
    for key, value in values.items():
        setattr(payment, key, value)
    if payload.status and payload.status != previous:
        payment.status = payload.status
        if payload.status == "COMPLETED":
            payment.current_handler = "—"
            payment.completed_at = datetime.now()
        elif payload.status == "WAITING_TRANSFER":
            payment.current_handler = transfer_handler_name(db, payment)
            payment.completed_at = None
        elif payload.status == "WAITING_AUTHORIZATION":
            payment.current_handler = user_name_for_role(db, ROLE_REVIEWER)
            payment.completed_at = None
        else:
            payment.current_handler = current_user.name
            payment.completed_at = None
    status_note = f"{previous} → {payment.status}" if previous != payment.status else None
    change_notes = "；".join(item for item in (payload.change_note, status_note) if item)
    audit(payment, current_user.name, "UPDATE_PAYMENT", "编辑付款记录", change_notes or None)
    db.commit()
    return payment_or_404(db, payment_id)


@app.delete("/api/payments/{payment_id}", status_code=204)
def delete_payment(payment_id: int, current_user: ReadyUser, db: Session = Depends(get_db)):
    """Delete a draft payment. Requires edit capability (any ready user) and DRAFT status."""
    payment = payment_or_404(db, payment_id)
    if payment.status != "DRAFT":
        raise HTTPException(409, "仅草稿状态的付款记录可以删除")
    # Remove stored PDF files first (if any), then cascade-delete ORM rows.
    for receipt in list(payment.receipts):
        path = settings.upload_dir / receipt.stored_filename
        if path.exists():
            try:
                path.unlink()
            except OSError:
                pass
    db.delete(payment)
    db.commit()


@app.post("/api/payments/{payment_id}/submit-order", response_model=PaymentOut)
def submit_order(payment_id: int, payload: WorkflowAction, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status != "DRAFT":
        raise HTTPException(409, "只有草稿可以创建订单")
    payment.status = "WAITING_TRANSFER"
    # 创建订单后进入待转账：指派给账户转账盾保管人（大博）/ 订单创建人角色。
    payment.current_handler = transfer_handler_name(db, payment)
    audit(payment, current_user.name, "CREATE_ORDER", "创建付款订单", payload.note)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/confirm-transfer", response_model=PaymentOut)
def confirm_transfer(payment_id: int, payload: WorkflowAction, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status != "WAITING_TRANSFER":
        raise HTTPException(409, "当前状态不能确认转账")
    if not can_confirm_transfer(current_user, payment, db):
        raise HTTPException(403, "确认转账仅限转账执行人（大博）、订单创建人角色或管理员")
    payment.status = "WAITING_AUTHORIZATION"
    payment.actual_transfer_date = payload.occurred_on or date.today()
    payment.transferrer = current_user.name
    payment.current_handler = user_name_for_role(db, ROLE_REVIEWER)
    audit(payment, current_user.name, "CONFIRM_TRANSFER", "确认转账", payload.note)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/confirm-authorization", response_model=PaymentOut)
def confirm_authorization(payment_id: int, payload: WorkflowAction, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status != "WAITING_AUTHORIZATION":
        raise HTTPException(409, "当前状态不能确认授权")
    occurred = payload.occurred_on or date.today()
    payment.authorization_time = datetime.combine(occurred, datetime.now().time().replace(microsecond=0))
    payment.authorizer = current_user.name
    if payment.payment_type == "INTERNAL":
        payment.status = "COMPLETED"
        payment.current_handler = "—"
        payment.completed_at = datetime.now()
        audit(payment, current_user.name, "CONFIRM_AUTHORIZATION", "确认授权并完成内部转账", payload.note)
    else:
        payment.status = "WAITING_PDF"
        payment.current_handler = payment.created_by
        audit(payment, current_user.name, "CONFIRM_AUTHORIZATION", "确认授权", payload.note)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/return", response_model=PaymentOut)
def return_payment(payment_id: int, payload: ReturnAction, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status in ("DRAFT", "COMPLETED"):
        raise HTTPException(409, "当前状态不能退回上一阶段")
    payment.status = previous_status(payment.status)
    if payment.status == "DRAFT":
        payment.current_handler = payment.created_by or user_name_for_role(db, ROLE_DRAFTER)
    elif payment.status == "WAITING_TRANSFER":
        payment.current_handler = transfer_handler_name(db, payment)
    else:
        payment.current_handler = user_name_for_role(db, ROLE_REVIEWER)
    audit(payment, current_user.name, "RETURN", "退回上一处理阶段", payload.reason)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/receipts", response_model=PaymentOut, status_code=201)
async def upload_receipt(
    payment_id: int, current_user: ReadyUser, file: UploadFile = File(...), db: Session = Depends(get_db),
):
    payment = payment_or_404(db, payment_id)
    if payment.payment_type == "INTERNAL":
        raise HTTPException(409, "内部转账无需上传 PDF 回单")
    if not can_edit_payment_record(current_user, payment.status):
        raise HTTPException(403, "已完成的付款仅 FEIZHANG 可以上传附件")
    if payment.status not in ("WAITING_PDF", "COMPLETED"):
        raise HTTPException(409, "仅在回单处理阶段或可编辑的已完成记录上可上传 PDF")
    filename = (file.filename or "").strip()
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(415, "仅支持 PDF 格式（文件名需以 .pdf 结尾）")
    # 部分浏览器会把 PDF 的 content-type 留空或标成 octet-stream，以文件头为准。
    content_type = (file.content_type or "").lower()
    if content_type and content_type not in ("application/pdf", "application/x-pdf", "application/octet-stream"):
        raise HTTPException(415, "仅支持 PDF 格式")
    content = await file.read(settings.max_pdf_size_mb * 1024 * 1024 + 1)
    if len(content) > settings.max_pdf_size_mb * 1024 * 1024:
        raise HTTPException(413, f"PDF 不能超过 {settings.max_pdf_size_mb} MB")
    if not content.startswith(b"%PDF-"):
        raise HTTPException(415, "文件内容不是有效 PDF")
    stored_filename = f"{payment.id}_{uuid.uuid4().hex}.pdf"
    path = settings.upload_dir / stored_filename
    path.write_bytes(content)
    payment.receipts.append(Receipt(
        original_filename=Path(filename).name,
        stored_filename=stored_filename,
        content_type="application/pdf",
        size_bytes=len(content),
        uploaded_by=current_user.name,
    ))
    audit(payment, current_user.name, "UPLOAD_PDF", "上传银行 PDF 回单", Path(filename).name)
    db.commit()
    return payment_or_404(db, payment_id)


@app.get("/api/payments/{payment_id}/receipts/{receipt_id}/download")
def download_receipt(payment_id: int, receipt_id: int, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    receipt = next((item for item in payment.receipts if item.id == receipt_id and not item.deleted), None)
    if not receipt:
        raise HTTPException(404, "PDF 不存在或已删除")
    path = settings.upload_dir / receipt.stored_filename
    if not path.exists():
        raise HTTPException(404, "PDF 文件不存在")
    return FileResponse(path, media_type="application/pdf", filename=receipt.original_filename)


@app.get("/api/payments/{payment_id}/receipts/{receipt_id}/preview")
def preview_receipt(payment_id: int, receipt_id: int, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    receipt = next((item for item in payment.receipts if item.id == receipt_id and not item.deleted), None)
    if not receipt:
        raise HTTPException(404, "PDF 不存在或已删除")
    path = settings.upload_dir / receipt.stored_filename
    if not path.exists():
        raise HTTPException(404, "PDF 文件不存在")
    return FileResponse(path, media_type="application/pdf")


@app.delete("/api/payments/{payment_id}/receipts/{receipt_id}", response_model=PaymentOut)
def delete_receipt(payment_id: int, receipt_id: int, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if not can_edit_payment_record(current_user, payment.status):
        raise HTTPException(403, "已完成的付款仅 FEIZHANG 可以编辑")
    receipt = next((item for item in payment.receipts if item.id == receipt_id and not item.deleted), None)
    if not receipt:
        raise HTTPException(404, "PDF 不存在或已删除")
    receipt.deleted = True
    receipt.deleted_by = current_user.name
    receipt.deleted_at = datetime.now()
    audit(payment, current_user.name, "DELETE_PDF", "删除银行 PDF 回单", receipt.original_filename)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/complete", response_model=PaymentOut)
def complete_payment(payment_id: int, payload: CompleteAction, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.payment_type == "INTERNAL":
        raise HTTPException(409, "内部转账在授权确认后自动完成")
    if payment.status != "WAITING_PDF":
        raise HTTPException(409, "当前状态不能完成付款")
    has_receipt = bool(visible_receipts(payment))
    if not has_receipt and not payload.skip_receipt:
        raise HTTPException(409, "未上传 PDF；如需继续，请明确选择跳过回单")
    payment.status = "COMPLETED"
    payment.current_handler = "—"
    payment.completed_at = datetime.now()
    audit(payment, current_user.name, "COMPLETE", "确认凭证完整并完成付款" if has_receipt else "跳过 PDF 回单并完成付款", payload.note)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/cancel-completion", response_model=PaymentOut)
def cancel_completion(payment_id: int, payload: ReturnAction, current_user: ReadyUser, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status != "COMPLETED":
        raise HTTPException(409, "该记录尚未完成")
    if not can_edit_payment_record(current_user, payment.status):
        raise HTTPException(403, "已完成的付款仅 FEIZHANG 可以编辑")
    payment.status = "WAITING_AUTHORIZATION" if payment.payment_type == "INTERNAL" else "WAITING_PDF"
    payment.current_handler = user_name_for_role(db, ROLE_REVIEWER) if payment.payment_type == "INTERNAL" else current_user.name
    payment.completed_at = None
    audit(payment, current_user.name, "CANCEL_COMPLETION", "取消完成状态", payload.reason)
    db.commit()
    return payment_or_404(db, payment_id)


@app.get("/api/archives", response_model=list[ArchiveOut])
def get_archives(current_user: ReadyUser, db: Session = Depends(get_db)):
    return [archive_to_out(item) for item in list_archives(db)]


@app.post("/api/archives", response_model=ArchiveOut, status_code=201)
def create_archive(payload: ArchiveCreate, current_user: ReadyUser, db: Session = Depends(get_db)):
    archive = generate_archive(
        db,
        period_type=payload.period_type,
        source="MANUAL",
        created_by=current_user.name,
        year=payload.year,
        month=payload.month,
        quarter=payload.quarter,
        date_from=payload.date_from,
        date_to=payload.date_to,
    )
    if archive is None:
        raise HTTPException(409, "该时间范围内没有付款记录")
    return archive_to_out(archive)


@app.get("/api/archives/{archive_id}", response_model=ArchiveOut)
def get_archive(archive_id: int, current_user: ReadyUser, db: Session = Depends(get_db)):
    return archive_to_out(archive_or_404(db, archive_id))


@app.get("/api/archives/{archive_id}/record.xlsx")
def download_archive_record(archive_id: int, current_user: ReadyUser, db: Session = Depends(get_db)):
    archive = archive_or_404(db, archive_id)
    path = archive_file_path(archive, "record")
    return FileResponse(
        path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=download_headers(archive.record_filename),
    )


@app.get("/api/archives/{archive_id}/report.xlsx")
def download_archive_report(archive_id: int, current_user: ReadyUser, db: Session = Depends(get_db)):
    archive = archive_or_404(db, archive_id)
    path = archive_file_path(archive, "report")
    return FileResponse(
        path,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=download_headers(archive.report_filename),
    )


@app.get("/api/database/export.json")
def export_database(current_user: User = Depends(require_roles(ROLE_REVIEWER)), db: Session = Depends(get_db)):
    payload = database_export(db)
    filename = f"payment_platform_{date.today().isoformat()}.json"
    return JSONResponse(
        content=payload,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/database/import")
async def import_database_file(
    current_user: User = Depends(require_roles(ROLE_REVIEWER)),
    confirm_replace: bool = Form(False),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    if not confirm_replace:
        raise HTTPException(400, "请确认覆盖导入后再继续")
    if not file.filename or not file.filename.lower().endswith(".json"):
        raise HTTPException(415, "仅支持平台导出的 JSON 数据文件")
    content = await file.read(10 * 1024 * 1024 + 1)
    if len(content) > 10 * 1024 * 1024:
        raise HTTPException(413, "导入文件不能超过 10 MB")
    try:
        payload = json.loads(content.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(422, "导入文件不是有效 JSON") from exc
    result = import_database(db, payload)
    return {"message": "数据库导入完成，PDF 文件不包含在数据库导入中", **result}
