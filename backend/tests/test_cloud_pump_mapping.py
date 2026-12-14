import unittest
from unittest.mock import patch
from backend.cloud_mapping_overrides import normalize_catalog
from backend.cloud_read import CloudReader, project_dashboard
from backend.parameter_write import cloud_format


class PumpCloudMappingTests(unittest.TestCase):
    def test_numeric_aliases_are_live_read_only_and_leave_empty_pwm_codes_unmapped(
        self,
    ):
        upstream = [
            {"code": str(register), "register": register, "kind": "live",
             "confidence": "confirmed", "unit": "%", "write_allowed": False,
             "write_code": None, "retry_when_empty": True}
            for register in (2115, 2116)
        ]
        rows = normalize_catalog([{"code": "T_PWM_Out2", "register": None}, *upstream])
        for code in ("2115", "2116"):
            row = next(r for r in rows if r["code"] == code)
            self.assertEqual(row["register"], int(code))
            self.assertEqual((row["kind"], row["confidence"]), ("live", "confirmed"))
            self.assertFalse(row["write_allowed"])
            with patch("backend.cloud_state.catalog", return_value=rows):
                with self.assertRaises(ValueError):
                    cloud_format(code, 50)
        self.assertIsNone(rows[0]["register"])
        self.assertEqual(normalize_catalog(rows), rows)
        self.assertTrue(all(row['retry_when_empty'] for row in rows[1:]))
        with self.assertRaises(ValueError):
            normalize_catalog(rows[:1])
        with self.assertRaises(ValueError):
            normalize_catalog([{"code": "2115", "register": 2054}, upstream[1]])
        with self.assertRaises(ValueError):
            normalize_catalog([{**upstream[0], "write_allowed": True}, upstream[1]])

    def test_cloud_zero_survives_and_empty_feedback_is_not_a_value(self):
        reader = CloudReader("test", "test", "test")
        reply = {
            "error_code": "0",
            "isReusltSuc": True,
            "objectResult": [
                {"code": "2115", "value": "0", "dataType": "DIGI1"},
                {"code": "2116", "value": ""},
            ],
        }
        with patch.object(reader, "_request_auth", return_value=reply):
            values = reader.read_codes(["2115", "2116"])
        self.assertEqual(values["2115"]["value"], "0")
        self.assertNotIn("2116", values)
        metric = project_dashboard(values)["pump_pwm"]
        self.assertEqual(metric["value"], "0")
        self.assertEqual(metric["unit"], "%")
