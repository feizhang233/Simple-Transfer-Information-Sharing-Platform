from __future__ import annotations

import os
import uuid
from datetime import date, datetime, time
from decimal import Decimal
from io import BytesIO
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from .config import get_settings
from .database import Base, SessionLocal, engine, get_db
from .models import BankAccount, OperationLog, Payment, Receipt, User
from .schemas import (
    AccountCreate,
    AccountOut,
    AccountUpdate,
    CompleteAction,
    DashboardBucket,
    PaymentCreate,
    PaymentOut,
    PaymentUpdate,
    ReturnAction,
    WorkflowAction,
)
from .seed import merge_account_aliases, seed_screenshot_transfers, sync_users
from .workflow import previous_status

settings = get_settings()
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
    with SessionLocal() as db:
        sync_users(db)
        merge_account_aliases(db)
        if settings.seed_screenshot_data:
            seed_screenshot_transfers(db)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


def account_or_404(db: Session, account_id: int) -> BankAccount:
    account = db.get(BankAccount, account_id)
    if not account:
        raise HTTPException(404, "银行账户不存在")
    return account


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


@app.get("/api/users", response_model=list[str])
def list_users(db: Session = Depends(get_db)) -> list[str]:
    return list(db.scalars(select(User.name).where(User.active.is_(True)).order_by(User.id)))


@app.get("/api/accounts", response_model=list[AccountOut])
def list_accounts(include_inactive: bool = True, db: Session = Depends(get_db)):
    query = select(BankAccount).order_by(BankAccount.active.desc(), BankAccount.id)
    if not include_inactive:
        query = query.where(BankAccount.active.is_(True))
    return list(db.scalars(query))


@app.post("/api/accounts", response_model=AccountOut, status_code=201)
def create_account(payload: AccountCreate, db: Session = Depends(get_db)):
    account = BankAccount(**payload.model_dump())
    db.add(account)
    db.commit()
    db.refresh(account)
    return account


@app.put("/api/accounts/{account_id}", response_model=AccountOut)
def update_account(account_id: int, payload: AccountUpdate, db: Session = Depends(get_db)):
    account = account_or_404(db, account_id)
    for key, value in payload.model_dump().items():
        setattr(account, key, value)
    db.commit()
    db.refresh(account)
    return account


@app.delete("/api/accounts/{account_id}", status_code=204)
def delete_account(account_id: int, db: Session = Depends(get_db)):
    account = account_or_404(db, account_id)
    used = db.scalar(select(func.count(Payment.id)).where(or_(Payment.account_id == account_id, Payment.transfer_in_account_id == account_id)))
    if used:
        raise HTTPException(409, "账户已被付款记录使用，请改为停用")
    db.delete(account)
    db.commit()


def filtered_payment_query(
    *, status: str | None, payment_type: str | None, account_id: int | None,
    payee: str | None, date_from: date | None, date_to: date | None, keyword: str | None,
):
    query = select(Payment).options(selectinload(Payment.receipts), selectinload(Payment.logs)).order_by(Payment.created_at.desc())
    if status:
        query = query.where(Payment.status == status)
    if payment_type:
        query = query.where(Payment.payment_type == payment_type)
    if account_id:
        query = query.where(Payment.account_id == account_id)
    if payee:
        query = query.where(Payment.payee_name.like(f"%{payee}%"))
    if date_from:
        query = query.where(Payment.payment_date >= date_from)
    if date_to:
        query = query.where(Payment.payment_date <= date_to)
    if keyword:
        token = f"%{keyword}%"
        query = query.where(or_(Payment.business_no.like(token), Payment.purpose.like(token), Payment.payee_name.like(token)))
    return query


@app.get("/api/payments/export.xlsx")
def export_payments(
    status: str | None = None, payment_type: str | None = None, account_id: int | None = None,
    payee: str | None = None, date_from: date | None = None, date_to: date | None = None,
    keyword: str | None = None, db: Session = Depends(get_db),
):
    payments = list(db.scalars(filtered_payment_query(status=status, payment_type=payment_type, account_id=account_id, payee=payee, date_from=date_from, date_to=date_to, keyword=keyword)).unique())
    accounts = {item.id: item for item in db.scalars(select(BankAccount))}
    status_names = {"WAITING_TRANSFER": "等待转账", "WAITING_AUTHORIZATION": "等待授权", "WAITING_PDF": "等待上传 PDF", "COMPLETED": "已完成"}
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = "付款记录"
    headers = ["业务编号", "付款类型", "付款日期", "付款账户", "收款方或转入账户", "金额", "付款用途", "当前状态", "录入人", "转账人", "授权人", "创建时间", "完成时间", "PDF 文件名"]
    sheet.append(headers)
    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="6750A4")
    for item in payments:
        recipient = item.payee_name if item.payment_type == "EXTERNAL" else accounts.get(item.transfer_in_account_id).name if accounts.get(item.transfer_in_account_id) else ""
        sheet.append([
            item.business_no, "对外付款" if item.payment_type == "EXTERNAL" else "内部转账", item.payment_date,
            accounts.get(item.account_id).name if accounts.get(item.account_id) else "", recipient, float(item.amount), item.purpose,
            status_names[item.status], item.created_by, item.transferrer or "", item.authorizer or "", item.created_at, item.completed_at,
            "；".join(receipt.original_filename for receipt in visible_receipts(item)),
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


@app.get("/api/payments", response_model=list[PaymentOut])
def list_payments(
    status: str | None = None, payment_type: str | None = None, account_id: int | None = None,
    payee: str | None = None, date_from: date | None = None, date_to: date | None = None,
    keyword: str | None = None, db: Session = Depends(get_db),
):
    return list(db.scalars(filtered_payment_query(status=status, payment_type=payment_type, account_id=account_id, payee=payee, date_from=date_from, date_to=date_to, keyword=keyword)).unique())


@app.post("/api/payments", response_model=PaymentOut, status_code=201)
def create_payment(payload: PaymentCreate, db: Session = Depends(get_db)):
    account = account_or_404(db, payload.account_id)
    if not account.active:
        raise HTTPException(409, "付款账户已停用")
    if payload.transfer_in_account_id:
        target = account_or_404(db, payload.transfer_in_account_id)
        if not target.active:
            raise HTTPException(409, "转入账户已停用")
    payment = Payment(**payload.model_dump(), status="WAITING_TRANSFER", current_handler=account.transfer_keeper)
    db.add(payment)
    db.flush()
    payment.business_no = f"PAY-{payload.payment_date:%Y%m%d}-{payment.id:04d}"
    audit(payment, payload.created_by, "CREATE", "创建并提交付款", "手动录入")
    db.commit()
    return payment_or_404(db, payment.id)


@app.get("/api/payments/{payment_id}", response_model=PaymentOut)
def get_payment(payment_id: int, db: Session = Depends(get_db)):
    return payment_or_404(db, payment_id)


@app.put("/api/payments/{payment_id}", response_model=PaymentOut)
def update_payment(payment_id: int, payload: PaymentUpdate, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status == "COMPLETED":
        raise HTTPException(409, "已完成记录需先取消完成状态")
    values = payload.model_dump(exclude={"operator", "change_note"})
    for key, value in values.items():
        setattr(payment, key, value)
    audit(payment, payload.operator, "UPDATE", "修改付款核心信息", payload.change_note)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/confirm-transfer", response_model=PaymentOut)
def confirm_transfer(payment_id: int, payload: WorkflowAction, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status != "WAITING_TRANSFER":
        raise HTTPException(409, "当前状态不能确认转账")
    payment.status = "WAITING_AUTHORIZATION"
    payment.actual_transfer_date = payload.occurred_on or date.today()
    payment.transferrer = payload.operator
    payment.current_handler = payment.account.authorization_keeper
    audit(payment, payload.operator, "CONFIRM_TRANSFER", "确认转账", payload.note)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/confirm-authorization", response_model=PaymentOut)
def confirm_authorization(payment_id: int, payload: WorkflowAction, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status != "WAITING_AUTHORIZATION":
        raise HTTPException(409, "当前状态不能确认授权")
    occurred = payload.occurred_on or date.today()
    payment.authorization_time = datetime.combine(occurred, datetime.now().time().replace(microsecond=0))
    payment.authorizer = payload.operator
    if payment.payment_type == "INTERNAL":
        payment.status = "COMPLETED"
        payment.current_handler = "—"
        payment.completed_at = datetime.now()
        audit(payment, payload.operator, "CONFIRM_AUTHORIZATION", "确认授权并完成内部转账", payload.note)
    else:
        payment.status = "WAITING_PDF"
        payment.current_handler = payment.created_by
        audit(payment, payload.operator, "CONFIRM_AUTHORIZATION", "确认授权", payload.note)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/return", response_model=PaymentOut)
def return_payment(payment_id: int, payload: ReturnAction, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status in ("WAITING_TRANSFER", "COMPLETED"):
        raise HTTPException(409, "当前状态不能退回上一阶段")
    payment.status = previous_status(payment.status)
    payment.current_handler = payment.account.transfer_keeper if payment.status == "WAITING_TRANSFER" else payment.account.authorization_keeper
    audit(payment, payload.operator, "RETURN", "退回上一处理阶段", payload.reason)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/receipts", response_model=PaymentOut, status_code=201)
async def upload_receipt(
    payment_id: int, operator: str = Form(...), file: UploadFile = File(...), db: Session = Depends(get_db),
):
    payment = payment_or_404(db, payment_id)
    if payment.payment_type == "INTERNAL":
        raise HTTPException(409, "内部转账无需上传 PDF 回单")
    if payment.status not in ("WAITING_PDF", "COMPLETED"):
        raise HTTPException(409, "仅等待上传 PDF 或已完成记录可以上传回单")
    if file.content_type != "application/pdf" or not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(415, "仅支持 PDF 格式")
    content = await file.read(settings.max_pdf_size_mb * 1024 * 1024 + 1)
    if len(content) > settings.max_pdf_size_mb * 1024 * 1024:
        raise HTTPException(413, f"PDF 不能超过 {settings.max_pdf_size_mb} MB")
    if not content.startswith(b"%PDF-"):
        raise HTTPException(415, "文件内容不是有效 PDF")
    stored_filename = f"{payment.id}_{uuid.uuid4().hex}.pdf"
    path = settings.upload_dir / stored_filename
    path.write_bytes(content)
    payment.receipts.append(Receipt(original_filename=Path(file.filename).name, stored_filename=stored_filename, content_type="application/pdf", size_bytes=len(content), uploaded_by=operator))
    audit(payment, operator, "UPLOAD_PDF", "上传银行 PDF 回单", Path(file.filename).name)
    db.commit()
    return payment_or_404(db, payment_id)


@app.get("/api/payments/{payment_id}/receipts/{receipt_id}/download")
def download_receipt(payment_id: int, receipt_id: int, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    receipt = next((item for item in payment.receipts if item.id == receipt_id and not item.deleted), None)
    if not receipt:
        raise HTTPException(404, "PDF 不存在或已删除")
    path = settings.upload_dir / receipt.stored_filename
    if not path.exists():
        raise HTTPException(404, "PDF 文件不存在")
    return FileResponse(path, media_type="application/pdf", filename=receipt.original_filename)


@app.delete("/api/payments/{payment_id}/receipts/{receipt_id}", response_model=PaymentOut)
def delete_receipt(payment_id: int, receipt_id: int, operator: str = Query(...), db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    receipt = next((item for item in payment.receipts if item.id == receipt_id and not item.deleted), None)
    if not receipt:
        raise HTTPException(404, "PDF 不存在或已删除")
    if payment.status == "COMPLETED" and len(visible_receipts(payment)) <= 1:
        raise HTTPException(409, "已完成记录必须保留至少一份回单")
    receipt.deleted = True
    receipt.deleted_by = operator
    receipt.deleted_at = datetime.now()
    audit(payment, operator, "DELETE_PDF", "删除银行 PDF 回单", receipt.original_filename)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/complete", response_model=PaymentOut)
def complete_payment(payment_id: int, payload: CompleteAction, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.payment_type == "INTERNAL":
        raise HTTPException(409, "内部转账在授权确认后自动完成")
    if payment.status != "WAITING_PDF":
        raise HTTPException(409, "当前状态不能完成付款")
    if not visible_receipts(payment):
        raise HTTPException(409, "至少上传一份 PDF 后才能完成")
    payment.status = "COMPLETED"
    payment.current_handler = "—"
    payment.completed_at = datetime.now()
    audit(payment, payload.operator, "COMPLETE", "确认凭证完整并完成付款", payload.note)
    db.commit()
    return payment_or_404(db, payment_id)


@app.post("/api/payments/{payment_id}/cancel-completion", response_model=PaymentOut)
def cancel_completion(payment_id: int, payload: ReturnAction, db: Session = Depends(get_db)):
    payment = payment_or_404(db, payment_id)
    if payment.status != "COMPLETED":
        raise HTTPException(409, "该记录尚未完成")
    payment.status = "WAITING_AUTHORIZATION" if payment.payment_type == "INTERNAL" else "WAITING_PDF"
    payment.current_handler = payment.account.authorization_keeper if payment.payment_type == "INTERNAL" else payment.created_by
    payment.completed_at = None
    audit(payment, payload.operator, "CANCEL_COMPLETION", "取消完成状态", payload.reason)
    db.commit()
    return payment_or_404(db, payment_id)


@app.get("/api/dashboard", response_model=list[DashboardBucket])
def dashboard(db: Session = Depends(get_db)):
    rows = db.execute(select(Payment.status, func.count(Payment.id), func.coalesce(func.sum(Payment.amount), 0)).group_by(Payment.status)).all()
    values = {row[0]: (row[1], row[2]) for row in rows}
    statuses = ("WAITING_TRANSFER", "WAITING_AUTHORIZATION", "WAITING_PDF", "COMPLETED")
    return [DashboardBucket(status=status, count=values.get(status, (0, Decimal("0")))[0], amount=values.get(status, (0, Decimal("0")))[1]) for status in statuses]
