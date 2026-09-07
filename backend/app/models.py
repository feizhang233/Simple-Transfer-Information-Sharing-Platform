from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Index, Numeric, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)
    username: Mapped[str | None] = mapped_column(String(40), unique=True, index=True, nullable=True)
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    role: Mapped[str] = mapped_column(String(32), default="DRAFTER", index=True)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=True)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)

    user: Mapped[User] = relationship()


class BankAccount(Base):
    __tablename__ = "bank_accounts"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100), unique=True)
    bank_name: Mapped[str] = mapped_column(String(160))
    account_no: Mapped[str] = mapped_column(String(64))
    transfer_keeper: Mapped[str] = mapped_column(String(40))
    authorization_keeper: Mapped[str] = mapped_column(String(40))
    note: Mapped[str | None] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, onupdate=datetime.now)


class AccountBalanceSnapshot(Base):
    __tablename__ = "account_balance_snapshots"
    __table_args__ = (
        UniqueConstraint("account_id", "snapshot_date", name="ux_account_balance_account_date"),
        Index("ix_account_balance_snapshot_date", "snapshot_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    account_id: Mapped[int] = mapped_column(ForeignKey("bank_accounts.id", ondelete="RESTRICT"), index=True)
    snapshot_date: Mapped[date] = mapped_column(Date)
    balance: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    created_by: Mapped[str] = mapped_column(String(40))
    updated_by: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, onupdate=datetime.now)

    account: Mapped[BankAccount] = relationship()


class PaymentNumberSequence(Base):
    __tablename__ = "payment_number_sequence"

    id: Mapped[int] = mapped_column(primary_key=True)
    value: Mapped[int] = mapped_column(default=0)


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (
        Index("ix_payments_status_date", "status", "payment_date"),
        Index("ix_payments_account_date", "account_id", "payment_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    business_no: Mapped[str | None] = mapped_column(String(32), unique=True, index=True)
    category: Mapped[str] = mapped_column(String(24), default="UNCATEGORIZED", server_default="UNCATEGORIZED", index=True)
    payment_type: Mapped[str] = mapped_column(String(20), index=True)
    payment_date: Mapped[date] = mapped_column(Date, index=True)
    account_id: Mapped[int | None] = mapped_column(ForeignKey("bank_accounts.id", ondelete="RESTRICT"), nullable=True)
    transfer_in_account_id: Mapped[int | None] = mapped_column(ForeignKey("bank_accounts.id", ondelete="RESTRICT"))
    source_account_name: Mapped[str | None] = mapped_column(String(180), nullable=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2))
    purpose: Mapped[str] = mapped_column(String(500))
    note: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(String(40))

    payee_name: Mapped[str | None] = mapped_column(String(180), index=True)
    payee_bank: Mapped[str | None] = mapped_column(String(180))
    payee_account: Mapped[str | None] = mapped_column(String(64))

    status: Mapped[str] = mapped_column(String(32), default="WAITING_TRANSFER", index=True)
    current_handler: Mapped[str] = mapped_column(String(40))
    actual_transfer_date: Mapped[date | None] = mapped_column(Date)
    transferrer: Mapped[str | None] = mapped_column(String(40))
    authorization_time: Mapped[datetime | None] = mapped_column(DateTime)
    authorizer: Mapped[str | None] = mapped_column(String(40))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, onupdate=datetime.now)

    account: Mapped[BankAccount | None] = relationship(foreign_keys=[account_id])
    transfer_in_account: Mapped[BankAccount | None] = relationship(foreign_keys=[transfer_in_account_id])
    receipts: Mapped[list["Receipt"]] = relationship(back_populates="payment", cascade="all, delete-orphan")
    logs: Mapped[list["OperationLog"]] = relationship(back_populates="payment", cascade="all, delete-orphan", order_by="OperationLog.created_at")


class Receipt(Base):
    __tablename__ = "receipts"

    id: Mapped[int] = mapped_column(primary_key=True)
    payment_id: Mapped[int] = mapped_column(ForeignKey("payments.id", ondelete="CASCADE"), index=True)
    original_filename: Mapped[str] = mapped_column(String(255))
    stored_filename: Mapped[str] = mapped_column(String(255), unique=True)
    content_type: Mapped[str] = mapped_column(String(80), default="application/pdf")
    size_bytes: Mapped[int]
    uploaded_by: Mapped[str] = mapped_column(String(40))
    uploaded_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
    deleted: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    deleted_by: Mapped[str | None] = mapped_column(String(40))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime)

    payment: Mapped[Payment] = relationship(back_populates="receipts")


class OperationLog(Base):
    __tablename__ = "operation_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    payment_id: Mapped[int] = mapped_column(ForeignKey("payments.id", ondelete="CASCADE"), index=True)
    operator: Mapped[str] = mapped_column(String(40))
    action: Mapped[str] = mapped_column(String(80))
    content: Mapped[str] = mapped_column(String(500))
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)

    payment: Mapped[Payment] = relationship(back_populates="logs")


class PaymentArchive(Base):
    __tablename__ = "payment_archives"
    __table_args__ = (
        UniqueConstraint("period_type", "period_key", "source", name="ux_payment_archives_period_source"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    period_type: Mapped[str] = mapped_column(String(16), index=True)
    period_key: Mapped[str] = mapped_column(String(48), index=True)
    period_label: Mapped[str] = mapped_column(String(80))
    date_from: Mapped[date] = mapped_column(Date, index=True)
    date_to: Mapped[date] = mapped_column(Date)
    source: Mapped[str] = mapped_column(String(16), default="MANUAL", index=True)
    created_by: Mapped[str] = mapped_column(String(40))
    payment_count: Mapped[int] = mapped_column(default=0)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), default=Decimal("0"))
    stored_prefix: Mapped[str] = mapped_column(String(64), unique=True)
    record_filename: Mapped[str] = mapped_column(String(180))
    record_stored_name: Mapped[str] = mapped_column(String(180))
    record_size_bytes: Mapped[int] = mapped_column(default=0)
    report_filename: Mapped[str] = mapped_column(String(180))
    report_stored_name: Mapped[str] = mapped_column(String(180))
    report_size_bytes: Mapped[int] = mapped_column(default=0)
    payer_summary: Mapped[str] = mapped_column(Text, default="[]")
    type_summary: Mapped[str] = mapped_column(Text, default="[]")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, onupdate=datetime.now)
