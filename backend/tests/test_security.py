import unittest
from types import SimpleNamespace

from app.security import (
    ROLE_ADMIN,
    ROLE_DRAFTER,
    ROLE_ORDER_CREATOR,
    ROLE_REVIEWER,
    can_edit_payment_record,
    has_role,
    hash_password,
    is_feizhang_user,
    verify_password,
)
from app.main import can_confirm_transfer


class SecurityTests(unittest.TestCase):
    def test_scrypt_hash_verifies_only_the_original_password(self) -> None:
        encoded = hash_password("A-strong-password-2026")

        self.assertTrue(encoded.startswith("scrypt$"))
        self.assertTrue(verify_password("A-strong-password-2026", encoded))
        self.assertFalse(verify_password("incorrect-password", encoded))
        self.assertFalse(verify_password("A-strong-password-2026", "not-a-password-hash"))

    def test_admin_has_all_roles(self) -> None:
        admin = SimpleNamespace(role=ROLE_ADMIN)
        drafter = SimpleNamespace(role=ROLE_DRAFTER)
        self.assertTrue(has_role(admin, ROLE_DRAFTER))
        self.assertTrue(has_role(admin, ROLE_ORDER_CREATOR))
        self.assertTrue(has_role(admin, ROLE_REVIEWER))
        self.assertTrue(has_role(drafter, ROLE_DRAFTER))
        self.assertFalse(has_role(drafter, ROLE_REVIEWER))

    def test_only_feizhang_can_edit_completed_payments(self) -> None:
        feizhang = SimpleNamespace(username="feizhang", name="FEIZHANG")
        other = SimpleNamespace(username="user2", name="付款执行")
        self.assertTrue(is_feizhang_user(feizhang))
        self.assertFalse(is_feizhang_user(other))
        self.assertTrue(can_edit_payment_record(other, "DRAFT"))
        self.assertTrue(can_edit_payment_record(other, "WAITING_TRANSFER"))
        self.assertFalse(can_edit_payment_record(other, "COMPLETED"))
        self.assertTrue(can_edit_payment_record(feizhang, "COMPLETED"))

    def test_dabo_can_confirm_transfer(self) -> None:
        dabo = SimpleNamespace(role=ROLE_ORDER_CREATOR, name="大博")
        reviewer = SimpleNamespace(role=ROLE_REVIEWER, name="琪语")
        admin = SimpleNamespace(role=ROLE_ADMIN, name="FEIZHANG")
        payment = SimpleNamespace(account=SimpleNamespace(transfer_keeper="大博"), account_id=1)
        self.assertTrue(can_confirm_transfer(dabo, payment, db=None))  # type: ignore[arg-type]
        self.assertTrue(can_confirm_transfer(admin, payment, db=None))  # type: ignore[arg-type]
        # 审核人不是订单创建人角色，且名字不是转账盾保管人 → 不可确认
        self.assertFalse(can_confirm_transfer(reviewer, payment, db=None))  # type: ignore[arg-type]
        # 转账盾保管人即使角色不是 ORDER_CREATOR 也可确认
        keeper = SimpleNamespace(role=ROLE_DRAFTER, name="大博")
        self.assertTrue(can_confirm_transfer(keeper, payment, db=None))  # type: ignore[arg-type]


if __name__ == "__main__":
    unittest.main()
