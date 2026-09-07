from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

PaymentType = Literal["EXTERNAL", "INTERNAL"]
PaymentStatus = Literal["DRAFT", "WAITING_TRANSFER", "WAITING_AUTHORIZATION", "WAITING_PDF", "COMPLETED"]
PaymentCategory = Literal["UNCATEGORIZED", "CONTRACT", "WAGES", "GENERAL", "INTERNAL"]
UserRole = Literal["DRAFTER", "ORDER_CREATOR", "REVIEWER", "ADMIN"]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class AccountBase(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    bank_name: str = Field(min_length=1, max_length=160)
    account_no: str = Field(min_length=4, max_length=64)
    transfer_keeper: str = Field(min_length=1, max_length=40)
    authorization_keeper: str = Field(min_length=1, max_length=40)
    note: str | None = None
    active: bool = True


class AccountCreate(AccountBase):
    pass


class AccountUpdate(AccountBase):
    pass


class AccountOut(AccountBase, ORMModel):
    id: int
    created_at: datetime
    updated_at: datetime


class AccountBalanceInput(BaseModel):
    account_id: int = Field(gt=0)
    balance: Decimal = Field(max_digits=18, decimal_places=2)
    expected_updated_at: datetime | None = None


class AccountBalanceBatchUpdate(BaseModel):
    balances: list[AccountBalanceInput] = Field(min_length=1)

    @model_validator(mode="after")
    def prevent_duplicate_accounts(self):
        account_ids = [item.account_id for item in self.balances]
        if len(account_ids) != len(set(account_ids)):
            raise ValueError("同一统计日期不能重复提交同一账户")
        return self


class AccountBalanceOut(ORMModel):
    id: int
    account_id: int
    snapshot_date: date
    balance: Decimal
    created_by: str
    updated_by: str
    created_at: datetime
    updated_at: datetime


class AccountBalanceDateSummary(BaseModel):
    snapshot_date: date
    recorded_count: int
    total_balance: Decimal
    updated_at: datetime


class PaymentBase(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    category: PaymentCategory = "UNCATEGORIZED"
    payment_type: PaymentType
    payment_date: date
    account_id: int | None = None
    transfer_in_account_id: int | None = None
    source_account_name: str | None = Field(default=None, min_length=1, max_length=180)
    amount: Decimal = Field(gt=0, max_digits=18, decimal_places=2)
    purpose: str = Field(min_length=1, max_length=500)
    note: str | None = None
    payee_name: str | None = None
    payee_bank: str | None = None
    payee_account: str | None = None

    @model_validator(mode="after")
    def validate_payment_target(self):
        if self.payment_type == "INTERNAL":
            if not self.account_id:
                raise ValueError("内部转账必须选择转出账户")
            if not self.transfer_in_account_id:
                raise ValueError("内部转账必须选择转入账户")
            if self.account_id == self.transfer_in_account_id:
                raise ValueError("转出账户和转入账户不能相同")
        else:
            if not self.source_account_name and not self.account_id:
                raise ValueError("对外付款必须填写付款账户")
            if not all([self.payee_name, self.payee_bank, self.payee_account]):
                raise ValueError("对外付款必须填写完整收款信息")
        return self


class PaymentCreate(PaymentBase):
    repeated_from_id: int | None = Field(default=None, gt=0)


class RepeatPaymentAction(BaseModel):
    payment_date: date | None = None
    note: str | None = Field(default=None, max_length=1000)


class PaymentUpdate(PaymentBase):
    change_note: str | None = None
    status: PaymentStatus | None = None


class OperationLogOut(ORMModel):
    id: int
    operator: str
    action: str
    content: str
    note: str | None
    created_at: datetime


class ReceiptOut(ORMModel):
    id: int
    original_filename: str
    size_bytes: int
    uploaded_by: str
    uploaded_at: datetime
    deleted: bool
    deleted_by: str | None
    deleted_at: datetime | None


class PaymentSummaryOut(ORMModel):
    id: int
    business_no: str
    category: PaymentCategory = "UNCATEGORIZED"
    payment_type: PaymentType
    payment_date: date
    account_id: int | None
    transfer_in_account_id: int | None
    source_account_name: str | None
    amount: Decimal
    purpose: str
    note: str | None
    created_by: str
    payee_name: str | None
    payee_bank: str | None
    payee_account: str | None
    status: PaymentStatus
    current_handler: str
    actual_transfer_date: date | None
    transferrer: str | None
    authorization_time: datetime | None
    authorizer: str | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime


class PaymentOut(PaymentSummaryOut):
    receipts: list[ReceiptOut] = []
    logs: list[OperationLogOut] = []

    @model_validator(mode="after")
    def hide_soft_deleted_receipts(self):
        """API 对外只返回未删除回单，避免前端把软删除文件当成仍可操作。"""
        self.receipts = [receipt for receipt in self.receipts if not receipt.deleted]
        return self


class PaymentCategoryUpdate(BaseModel):
    category: PaymentCategory
    expected_updated_at: datetime


class PaymentPage(BaseModel):
    items: list[PaymentSummaryOut]
    total: int
    total_amount: Decimal
    page: int
    page_size: int


class WorkflowAction(BaseModel):
    occurred_on: date | None = None
    note: str | None = None


class ReturnAction(WorkflowAction):
    reason: str = Field(min_length=1, max_length=1000)


class CompleteAction(BaseModel):
    note: str | None = None
    skip_receipt: bool = False


class UserOut(ORMModel):
    id: int
    username: str
    name: str
    role: UserRole
    active: bool
    must_change_password: bool


class LoginRequest(BaseModel):
    username: str = Field(min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    password: str = Field(min_length=8, max_length=256)


class SessionOut(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserOut


class ProfileUpdate(BaseModel):
    current_password: str = Field(min_length=8, max_length=256)
    username: str | None = Field(default=None, min_length=3, max_length=40, pattern=r"^[A-Za-z0-9_.-]+$")
    name: str | None = Field(default=None, min_length=1, max_length=40)
    new_password: str | None = Field(default=None, min_length=8, max_length=256)


class ProfileResult(BaseModel):
    user: UserOut
    access_token: str | None = None


ArchivePeriodType = Literal["MONTH", "QUARTER", "YEAR", "CUSTOM"]
ArchiveSource = Literal["AUTO", "MANUAL"]


class ArchiveCreate(BaseModel):
    period_type: ArchivePeriodType
    year: int | None = Field(default=None, ge=2000, le=2100)
    month: int | None = Field(default=None, ge=1, le=12)
    quarter: int | None = Field(default=None, ge=1, le=4)
    date_from: date | None = None
    date_to: date | None = None


class ArchivePayerRow(BaseModel):
    payer: str
    count: int
    amount: Decimal
    external_count: int
    external_amount: Decimal
    internal_count: int
    internal_amount: Decimal


class ArchiveTypeRow(BaseModel):
    payment_type: PaymentType
    label: str
    count: int
    amount: Decimal
    payer_count: int


class ArchiveOut(ORMModel):
    id: int
    period_type: ArchivePeriodType
    period_key: str
    period_label: str
    date_from: date
    date_to: date
    source: ArchiveSource
    created_by: str
    payment_count: int
    total_amount: Decimal
    record_filename: str
    record_size_bytes: int
    report_filename: str
    report_size_bytes: int
    payer_summary: list[ArchivePayerRow] = []
    type_summary: list[ArchiveTypeRow] = []
    created_at: datetime
    updated_at: datetime
