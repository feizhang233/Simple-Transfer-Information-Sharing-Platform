from .schemas import PaymentStatus

NEXT_STATUS: dict[PaymentStatus, PaymentStatus] = {
    "WAITING_TRANSFER": "WAITING_AUTHORIZATION",
    "WAITING_AUTHORIZATION": "WAITING_PDF",
    "WAITING_PDF": "COMPLETED",
    "COMPLETED": "COMPLETED",
}

PREVIOUS_STATUS: dict[PaymentStatus, PaymentStatus] = {
    "WAITING_TRANSFER": "WAITING_TRANSFER",
    "WAITING_AUTHORIZATION": "WAITING_TRANSFER",
    "WAITING_PDF": "WAITING_AUTHORIZATION",
    "COMPLETED": "WAITING_PDF",
}


def next_status(status: PaymentStatus) -> PaymentStatus:
    return NEXT_STATUS[status]


def previous_status(status: PaymentStatus) -> PaymentStatus:
    return PREVIOUS_STATUS[status]
