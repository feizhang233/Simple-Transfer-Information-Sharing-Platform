"""Short identifiers allocated inside the same transaction as a new payment."""
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .models import Payment, PaymentNumberSequence


def next_business_number(db: Session) -> str:
    if db.get(PaymentNumberSequence, 1) is None:
        try:
            with db.begin_nested():
                db.add(PaymentNumberSequence(id=1, value=0))
                db.flush()
        except IntegrityError:
            # Another creator initialized the one shared sequence first.
            pass
    while True:
        # UPDATE acquires the row write lock until the caller commits. It works
        # on both MySQL and SQLite without relying on SELECT FOR UPDATE support.
        db.execute(update(PaymentNumberSequence).where(PaymentNumberSequence.id == 1)
                   .values(value=PaymentNumberSequence.value + 1))
        number = db.scalar(select(PaymentNumberSequence.value).where(PaymentNumberSequence.id == 1))
        candidate = f"P{number:06d}"
        # Imported identifiers remain immutable, even if their database IDs changed.
        if db.scalar(select(Payment.id).where(Payment.business_no == candidate)) is None:
            return candidate
