"""No-network full scan tests with reviewed code kinds and unsupported bisection."""
import unittest
from unittest.mock import patch, Mock
from pathlib import Path
from tempfile import TemporaryDirectory

from backend import cloud_state
from backend.cloud_read import UnsupportedCloudCode, read_register
from backend.last_values import LastValues


class FullCatalogScanTests(unittest.TestCase):
    def test_unit_address_has_no_temperature_unit(self):
        account = ("test-user", "test-password", "test-device")
        catalog = [
            {"code": "H10", "register": 1024, "confidence": "confirmed", "unit": "°C"},
            {"code": "T04", "register": 2048, "confidence": "confirmed", "unit": "°C"},
        ]
        cloud_values = {"H10": {"value": "3", "unit": "°C"},
                        "T04": {"value": 8.5, "unit": "°C"}}
        reader = Mock()
        reader.read_codes.return_value = cloud_values
        with TemporaryDirectory() as tmp:
            store = LastValues(Path(tmp) / "last.sqlite", identity=lambda: "test")
            with patch.object(cloud_state, "catalog", return_value=catalog), \
                    patch.object(cloud_state, "_reset_if_changed", return_value=account), \
                    patch.object(cloud_state, "_ROWS", cloud_values), \
                    patch.object(cloud_state, "merge"), \
                    patch("backend.cloud_read.credentials", return_value=account), \
                    patch("backend.cloud_read._reader", return_value=reader):
                result = read_register(1024)
                self.assertEqual((result["value"], result["unit"]), ("3", ""))
                rows = {row["code"]: row for row in cloud_state.value_rows()["items"]}
                self.assertEqual(rows["H10"]["unit"], "")
                self.assertEqual(rows["T04"]["unit"], "°C")

            store.remember({"1024": {**cloud_values["H10"], "transport": "cloud",
                                     "timestamp": "2026-01-01T00:00:00+00:00"}})
            self.assertEqual(store.values()["1024"]["unit"], "")

    def test_all_known_candidates_tried_without_losing_valid_results(self):
        account = ("not-real-user", "not-real-password", "not-real-device")
        candidates = [
            {"code": "T04", "name": "Außentemperatur", "kind": "live",
             "group": "T", "register": 2048, "confidence": "confirmed", "unit": "°C"},
            {"code": "UNKNOWN", "name": "Unknown", "kind": "other",
             "group": "CLOUD", "register": None, "confidence": "", "unit": ""},
        ]
        calls = []
        reader = Mock()

        def read_codes(codes):
            calls.append(codes)
            if "UNKNOWN" in codes:
                raise UnsupportedCloudCode("Cloud-Code von API nicht unterstützt")
            return {"T04": {"value": -2.1, "unit": "°C"}}
        reader.read_codes.side_effect = read_codes

        with patch("backend.cloud_state._account", return_value=account), \
                patch("backend.cloud_state.catalog", return_value=candidates), \
                patch("backend.cloud_state._reader", return_value=reader):
            cloud_state._reset_if_changed()
            cloud_state._scan_worker(account, candidates)
            values = cloud_state.value_rows()

        self.assertEqual(values["status"], "complete")
        self.assertEqual(values["supported"], 1)
        known = next(row for row in values["items"] if row["code"] == "T04")
        unknown = next(row for row in values["items"] if row["code"] == "UNKNOWN")
        self.assertEqual(known["value"], -2.1)
        self.assertIsNone(unknown["value"])
        self.assertGreaterEqual(len(calls), 3)

    def test_persisted_cache_restores_last_values_as_stale_without_identifiers(self):
        account = ("sample@example.invalid", "secret-token-not-committed", "device-test-01")
        with TemporaryDirectory() as tmp:
            cache_path = Path(tmp) / "last.json"
            with patch.object(cloud_state, "_CACHE_FILE", cache_path), \
                    patch("backend.cloud_state._account", return_value=account):
                with cloud_state._LOCK:
                    cloud_state._SOURCE = None
                    cloud_state._ROWS.clear()
                cloud_state.merge({"T01": {"value": 39.4, "unit": "°C"}}, source=account)
                self.assertTrue(cache_path.is_file())
                raw = cache_path.read_text(encoding="utf-8")
                self.assertNotIn("secret-token", raw)
                self.assertNotIn("sample@example.invalid", raw)
                self.assertNotIn("device-test-01", raw)
                with cloud_state._LOCK:
                    cloud_state._SOURCE = None
                    cloud_state._ROWS.clear()
                restored = cloud_state.cached_raw_values()
                self.assertEqual(restored["T01"]["value"], 39.4)
                self.assertEqual(restored["T01"]["quality"], "cached")
                with cloud_state._LOCK:
                    cloud_state._ROWS["T01"]["timestamp"] = "2026-01-01T00:00:00+00:00"
                self.assertEqual(cloud_state.cached_raw_values()["T01"]["quality"], "stale")
                with cloud_state._LOCK:
                    cloud_state._SOURCE = None
                    cloud_state._ROWS.clear()

    def test_logging_is_bounded(self):
        for i in range(170):
            cloud_state.log_event("read", "Cloud gelesen", count=i)
        self.assertLessEqual(len(cloud_state.logs()), 150)


if __name__ == "__main__":
    unittest.main()
