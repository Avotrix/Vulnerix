"""Unit tests for cpe_worker name handling and scoring (no NVD or database calls)."""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import cpe_worker as cw  # noqa: E402


class NameTokens(unittest.TestCase):
    def test_build_flavour_after_version_is_dropped(self):
        self.assertEqual(cw.name_tokens("ImageMagick 7.1.2-10 Q16-HDRI (64-bit) (2025-12-01)"), ["imagemagick"])
        self.assertEqual(cw.name_tokens("Mozilla Firefox 128.0 (x64 en-US)"), ["mozilla", "firefox"])

    def test_names_without_dotted_version_are_unchanged(self):
        self.assertEqual(cw.name_tokens("Chrome Remote Desktop Host"), ["chrome", "remote", "desktop"])
        self.assertEqual(cw.name_tokens("Microsoft Visual C++ 2015-2022 Redistributable (x64) - 14.38.33130"),
                         ["microsoft", "visual", "c++", "redistributable"])


class Score(unittest.TestCase):
    def test_imagemagick_resolves(self):
        n = cw.name_tokens("ImageMagick 7.1.2-10 Q16-HDRI (64-bit) (2025-12-01)")
        p = cw.publisher_tokens("ImageMagick Studio LLC")
        self.assertGreaterEqual(cw.score("imagemagick", "imagemagick", n, p), cw.RESOLVED_MIN)

    def test_different_product_from_same_vendor_is_not_auto_accepted(self):
        n = cw.name_tokens("Chrome Remote Desktop Host")
        p = cw.publisher_tokens("Google LLC")
        self.assertLess(cw.score("google", "chrome", n, p), cw.RESOLVED_MIN)


if __name__ == "__main__":
    unittest.main()
