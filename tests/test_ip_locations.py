"""Unit tests for packing the IP location file (no database or download needed)."""
import datetime
import os
import socket
import struct
import sys
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import ip_locations  # noqa: E402


def row(first, country="IN", region="Delhi", city="Delhi"):
    return [first, first, "AS", country, region, city, "0", "0"]


class Pack(unittest.TestCase):
    def test_ranges_of_the_same_place_are_joined_and_families_are_kept_apart(self):
        names, blocks, total = ip_locations.pack([row("1.0.0.0"), row("1.0.1.0"), row("1.0.2.0", "AU", "", ""), row("2001:db8::")])
        self.assertEqual(total, 4)
        self.assertEqual(names, {("IN", "Delhi", "Delhi"): 1, ("AU", "", ""): 2})
        v4 = socket.inet_aton("1.0.0.0") + struct.pack(">I", 1) + socket.inet_aton("1.0.2.0") + struct.pack(">I", 2)
        self.assertEqual(blocks[0], (4, socket.inet_aton("1.0.0.0"), v4))
        self.assertEqual((blocks[1][0], len(blocks[1][2])), (6, 12))

    def test_blocks_are_split(self):
        rows = [row(socket.inet_ntoa(struct.pack(">I", i * 256)), city=str(i % 2)) for i in range(ip_locations.BLOCK + 1)]
        _, blocks, _ = ip_locations.pack(rows)
        self.assertEqual([len(b) // 8 for _, _, b in blocks], [ip_locations.BLOCK, 1])

    def test_unsorted_files_are_refused(self):
        with self.assertRaises(ValueError):
            ip_locations.pack([row("2.0.0.0"), row("1.0.0.0", city="X")])
        with self.assertRaises(ValueError):
            ip_locations.pack([row("2001:db8::"), row("1.0.0.0")])

    def test_last_month_is_the_fallback(self):
        self.assertEqual(ip_locations.months(datetime.date(2027, 1, 3)), ["2027-01", "2026-12"])


if __name__ == "__main__":
    unittest.main()
