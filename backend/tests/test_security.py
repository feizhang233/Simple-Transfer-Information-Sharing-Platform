import unittest

from app.security import hash_password, verify_password


class SecurityTests(unittest.TestCase):
    def test_scrypt_hash_verifies_only_the_original_password(self) -> None:
        encoded = hash_password("A-strong-password-2026")

        self.assertTrue(encoded.startswith("scrypt$"))
        self.assertTrue(verify_password("A-strong-password-2026", encoded))
        self.assertFalse(verify_password("incorrect-password", encoded))
        self.assertFalse(verify_password("A-strong-password-2026", "not-a-password-hash"))


if __name__ == "__main__":
    unittest.main()
