import unittest
from types import SimpleNamespace

from app.security import (
    ROLE_ADMIN,
    ROLE_DRAFTER,
    ROLE_ORDER_CREATOR,
    ROLE_REVIEWER,
    has_role,
    hash_password,
    verify_password,
)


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


if __name__ == "__main__":
    unittest.main()
