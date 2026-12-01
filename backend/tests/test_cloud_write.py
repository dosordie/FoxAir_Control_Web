"""Only allowlisted Mode/R02 PHNIX controls, no retries and verified readback."""
import json
import unittest
from unittest.mock import Mock, patch

from backend import cloud_write
from backend.cloud_write import WriteConflictError, WriteValidationError
from backend.cloud_read import API_ROOT, CloudError, CloudReader


class CloudFirstWriteTests(unittest.TestCase):
    def setUp(self):
        self.reader = Mock()
        self.reader.token = "fake"
        self.reader.device_code = "device-in-tests"
        self.reader._ok.side_effect = lambda x: bool(x.get("isReusltSuc"))
        self.reader._post.return_value = {"isReusltSuc": True}
        self.acc = ("test@example.invalid", "not-a-secret", "device-in-tests")
        self.patches = [
            patch("backend.cloud_write.credentials", return_value=self.acc),
            patch("backend.cloud_write._reader", return_value=self.reader),
            patch("backend.cloud_write.merge"),
            patch("backend.cloud_write.log_event"),
            patch("backend.cloud_write.time.sleep"),
            patch.object(cloud_write, "_LAST_WRITE", 0.0),
        ]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in reversed(self.patches):
            p.stop()

    def test_curve_point_cloud_write_obeys_fresh_target_limits(self):
        grant={"code":"CP1-1","register":1250,"write_allowed":True,"write_code":"CP1-1"}
        self.reader.read_codes.return_value={"CP1-1":{"value":"40"},"R10":{"value":"20"},"R11":{"value":"55"},"H36":{"value":"2"}}
        with patch("backend.cloud_state.catalog",return_value=[grant]):
            with self.assertRaisesRegex(WriteValidationError,"R10/R11"):
                cloud_write.write_control("CP1-1","60","40")
        self.reader._post.assert_not_called()

    def test_mode_writes_once_with_readback(self):
        self.reader.read_codes.side_effect = [
            {"Mode": {"value": "0"}},
            {"Mode": {"value": "1"}},
        ]
        reply = cloud_write.write_control("Mode", 1, 0)
        self.assertTrue(reply["confirmed"])
        self.assertEqual(reply["status"], "confirmed")
        self.reader._post.assert_called_once_with(
            "app/device/control?lang=en",
            {"appId": "16", "param": [{"deviceCode": "device-in-tests",
                                     "protocolCode": "Mode", "value": "1"}]},
            token="fake",
        )
        self.assertEqual(self.reader.read_codes.call_count, 2)

    def test_power_uses_binary_engineering_payload_and_readback(self):
        self.reader.read_codes.side_effect = [{"Power":{"value":0}},{"Power":{"value":1}}]
        self.assertTrue(cloud_write.write_control("Power",1,0)["confirmed"])
        self.reader._post.assert_called_once()
        self.assertEqual(self.reader._post.call_args.args[1]["param"][0]["value"],"1")

    def test_manual_silent_reader_rejects_cached_or_ambiguous_values(self):
        reader = CloudReader("test", "test", "test")
        item = {"code": "hanControl", "value": 2}
        for rows in ([{**item, "stale": True}], [item, item]):
            with self.subTest(rows=rows), patch.object(
                reader, "_request_auth",
                return_value={"error_code": "0", "isReusltSuc": True, "objectResult": rows},
            ):
                self.assertEqual(reader.read_codes(["hanControl"]), {})

    def test_manual_silent_preserves_other_bits_and_retries_only_readback(self):
        reader = CloudReader(*self.acc)
        reader.token = "fake"
        reads = [
            {"hanControl": {"value": "0000000000001000"}},
            {"hanControl": {"value": 8}},
            {"hanControl": {"value": 10}},
        ]
        response = Mock(status=200, headers={})
        response.read.return_value = b'{"isReusltSuc": true}'
        with (
            patch("backend.cloud_write._reader", return_value=reader),
            patch("backend.transport_selection.allows", return_value=True),
            patch("backend.transport_selection.paused", return_value=False),
            patch.object(reader, "read_codes", side_effect=reads) as read_codes,
            patch("backend.cloud_read.urllib.request.urlopen") as urlopen,
        ):
            urlopen.return_value.__enter__.return_value = response
            result = cloud_write.write_silent(True, 8)
        self.assertTrue(result["confirmed"])
        self.assertEqual(read_codes.call_count, 3)
        urlopen.assert_called_once()
        request = urlopen.call_args.args[0]
        self.assertEqual(request.full_url, f"{API_ROOT}/app/device/control?lang=de")
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(request.get_header("X-token"), "fake")
        self.assertEqual(
            json.loads(request.data),
            {"appId": "16", "param": [{
                "deviceCode": "device-in-tests",
                "protocolCode": "hanControl",
                "value": "0000000000001010",
            }]},
        )

    def test_manual_silent_refuses_action_bits_or_a_changed_baseline(self):
        with patch("backend.transport_selection.allows", return_value=True):
            for word, expected in ((1, 1), (4, 4), (8, 0)):
                with self.subTest(word=word, expected=expected):
                    self.reader.read_codes.return_value = {"hanControl": {"value": word}}
                    with self.assertRaises(WriteConflictError):
                        cloud_write.write_silent(True, expected)
        self.reader._post.assert_not_called()

    def test_manual_silent_requires_full_word_readback(self):
        self.reader.read_codes.side_effect = [
            {"hanControl": {"value": 8}},
            *[{"hanControl": {"value": 2}}] * 3,
        ]
        with patch("backend.transport_selection.allows", return_value=True):
            self.assertFalse(cloud_write.write_silent(True, 8)["confirmed"])
        self.reader._post.assert_called_once()

    def test_silent_rejects_nonbinary_before_network(self):
        with self.assertRaises(WriteValidationError): cloud_write.write_control("H22",2,0)
        self.reader.read_codes.assert_not_called()

    def test_r02_uses_live_r10_r11_limits_and_cloud_engineering_value(self):
        self.reader.read_codes.side_effect = [
            {"R02": {"value": "35.0"}, "R10": {"value": 25}, "R11": {"value": 53}},
            {"R02": {"value": "42.5"}},
        ]
        result = cloud_write.write_control("R02", "42,5", "35.0")
        self.assertTrue(result["confirmed"])
        payload = self.reader._post.call_args.args[1]
        self.assertEqual(payload["param"][0]["value"], "42.5")

    def test_stale_expected_value_refuses_any_write(self):
        self.reader.read_codes.return_value = {"Mode": {"value": "1"}}
        with self.assertRaises(WriteConflictError):
            cloud_write.write_control("Mode", 2, 0)
        self.reader._post.assert_not_called()

    def test_soll_outside_live_bounds_refuses_any_write(self):
        self.reader.read_codes.return_value = {
            "R02": {"value": 35}, "R10": {"value": 30}, "R11": {"value": 45}
        }
        with self.assertRaises(WriteValidationError):
            cloud_write.write_control("R02", 46, 35)
        self.reader._post.assert_not_called()

    def test_mode_unapproved_value_refuses_before_network(self):
        with self.assertRaises(WriteValidationError):
            cloud_write.write_control("Mode", 7, 0)
        self.reader.read_codes.assert_not_called()

    def test_network_error_does_not_repeat_control(self):
        self.reader.read_codes.return_value = {"Mode": {"value": "0"}}
        self.reader._post.side_effect = CloudError("Cloud-Timeout")
        result = cloud_write.write_control("Mode", 1, 0)
        self.assertFalse(result["confirmed"])
        self.assertEqual(result["status"], "unconfirmed")
        self.reader._post.assert_called_once()
        self.assertEqual(self.reader.read_codes.call_count, 1)

    def test_readback_mismatch_not_claimed_as_success(self):
        self.reader.read_codes.side_effect = [
            {"Mode": {"value": 0}},
            {"Mode": {"value": 0}},
        ]
        result = cloud_write.write_control("Mode", 1, 0)
        self.assertFalse(result["confirmed"])
        self.assertEqual(result["status"], "unconfirmed")
        self.reader._post.assert_called_once()


if __name__ == "__main__":
    unittest.main()
