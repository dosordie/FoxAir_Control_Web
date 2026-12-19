"""Restricted updater: filesystem trigger only, no arbitrary shell execution."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from backend import docker_update_request, web_update


class WebUpdateTests(unittest.TestCase):
    def setUp(self):
        for item in (
            patch(
                "backend.build_info.info",
                return_value={
                    "version": "0.1.0",
                    "display_version": "0.1.0 (legacy/main)",
                    "source_commit": "a" * 40,
                    "build_channel": "legacy/main",
                    "build_consistent": False,
                },
            ),
            patch(
                "backend.releases.latest",
                return_value={
                    "version": "0.1.0",
                    "source_commit": "a" * 40,
                    "frontend_source_commit": "a" * 40,
                    "notes_url": "https://github.com/dosordie/FoxAir_Control_Web/releases/tag/v0.1.0",
                },
            ),
        ):
            item.start()
            self.addCleanup(item.stop)

    def test_container_never_invokes_systemd_or_creates_trigger(self):
        with (
            patch.dict("os.environ", {"FOXAIR_CONTAINER": "1"}),
            patch(
                "backend.docker_updates.latest",
                return_value={"version": "0.1.3", "source_commit": "b" * 40},
            ),
            patch.object(web_update, "_status_unit") as unit,
        ):
            result = web_update.status()
            self.assertEqual(result["update_mode"], "container")
            self.assertTrue(result["update_available"])
            self.assertEqual(result["available_version"], "0.1.3")
            with self.assertRaises(RuntimeError):
                web_update.request_update()
            unit.assert_not_called()

    def test_managed_container_only_queues_the_released_image_digest(self):
        release = {
            "version": "0.1.1",
            "source_commit": "b" * 40,
            "frontend_source_commit": "b" * 40,
            "image_digest": "sha256:" + "c" * 64,
        }
        with (
            TemporaryDirectory() as tmp,
            patch.dict("os.environ", {"FOXAIR_CONTAINER": "1"}),
            patch.object(docker_update_request, "DIRECTORY", Path(tmp)),
            patch("backend.releases.latest", return_value=release),
            patch.object(docker_update_request, "latest", return_value=release),
            patch.object(web_update, "_status_unit") as unit,
        ):
            request = Path(tmp) / "requests/pending"
            request.parent.mkdir()
            status = Path(tmp) / "status"
            status.write_text("idle")
            self.assertTrue(web_update.status()["installed"])
            self.assertEqual(web_update.status()["available_version"], "0.1.1")
            self.assertEqual(web_update.request_update(), {"requested": True})
            self.assertEqual(request.read_text(), release["image_digest"])
            self.assertTrue(web_update.status()["pending"])
            with self.assertRaisesRegex(RuntimeError, "bereits"):
                web_update.request_update()
            status.write_text("running")
            self.assertTrue(web_update.status()["running"])
            request.unlink()
            status.write_text("rolled_back")
            result = web_update.status()
            self.assertFalse(result["running"])
            self.assertIn("wiederhergestellt", result["last_result"])
            unit.assert_not_called()

    def test_managed_work_image_is_not_replaced_by_same_version_release(self):
        release = {"version": "0.1.21", "source_commit": "b" * 40}
        build = {
            "version": "0.1.21",
            "source_commit": "a" * 40,
            "build_channel": "work",
        }
        self.assertFalse(docker_update_request.available(release, build))

    def test_work_update_requires_matching_frontend_and_uses_fixed_trigger(self):
        with (
            TemporaryDirectory() as tmp,
            patch(
                "backend.build_info.info",
                return_value={
                    "version": "0.1.0",
                    "source_commit": "a" * 40,
                    "display_version": "0.1.0-dev+aaaaaaaaaa",
                    "build_channel": "work",
                    "build_consistent": True,
                },
            ),
            patch.object(
                web_update,
                "_status_unit",
                side_effect=lambda name: {
                    "LoadState": "loaded",
                    "ActiveState": "active"
                    if name == web_update.PATH_UNIT
                    else "inactive",
                },
            ),
            patch.object(web_update, "_remote_sha", return_value="b" * 40),
            patch.object(
                web_update, "_remote_build_sha", return_value="a" * 40
            ) as artifact,
        ):
            status = web_update.status()
            self.assertEqual(status["update_mode"], "work")
            self.assertEqual(status["check_status"], "building")
            self.assertFalse(status["update_available"])
            flag = Path(tmp) / "update-request"
            with patch.object(web_update, "TRIGGER", flag):
                with self.assertRaisesRegex(RuntimeError, "Frontend-Build"):
                    web_update.request_update()
                self.assertFalse(flag.exists())
                artifact.return_value = "b" * 40
                self.assertTrue(web_update.status()["update_available"])
                self.assertEqual(web_update.request_update(), {"requested": True})
                self.assertEqual(flag.read_bytes(), b"")

    def test_older_latest_release_is_not_an_upgrade(self):
        with (
            patch(
                "backend.build_info.info",
                return_value={
                    "version": "0.2.0",
                    "display_version": "0.2.0",
                    "source_commit": "b" * 40,
                    "build_channel": "release",
                    "build_consistent": True,
                },
            ),
            patch.object(web_update, "_status_unit", return_value={}),
        ):
            self.assertFalse(web_update.status()["update_available"])
            with self.assertRaises(RuntimeError):
                web_update.request_update()

    def test_request_creates_only_fixed_trigger_once(self):
        with TemporaryDirectory() as tmp:
            flag = Path(tmp) / "update-request"

            def unit(unit):
                return {
                    "LoadState": "loaded",
                    "ActiveState": "active"
                    if unit == web_update.PATH_UNIT
                    else "inactive",
                }

            with (
                patch.object(web_update, "TRIGGER", flag),
                patch.object(web_update, "_status_unit", side_effect=unit),
            ):
                result = web_update.request_update()
                self.assertTrue(result["requested"])
                self.assertTrue(flag.is_file())
                self.assertEqual(flag.read_bytes(), b"")
                with self.assertRaises(RuntimeError):
                    web_update.request_update()

    def test_disabled_watcher_refuses_request(self):
        with TemporaryDirectory() as tmp:
            flag = Path(tmp) / "update-request"
            with (
                patch.object(web_update, "TRIGGER", flag),
                patch.object(
                    web_update,
                    "_status_unit",
                    return_value={"LoadState": "not-found", "ActiveState": "inactive"},
                ),
            ):
                with self.assertRaises(RuntimeError):
                    web_update.request_update()
                self.assertFalse(flag.exists())

    def test_version_status_detects_incomplete_deployment(self):
        head = "a" * 40
        older = "b" * 40
        with (
            patch.object(web_update, "_current_sha", return_value=head),
            patch.object(web_update, "_remote_sha", return_value=head),
            patch.object(web_update, "_deployed_sha", return_value=older),
            patch.object(web_update, "_remote_build_sha", return_value=head),
            patch.object(
                web_update,
                "_status_unit",
                return_value={
                    "LoadState": "loaded",
                    "ActiveState": "inactive",
                    "Result": "success",
                },
            ),
        ):
            result = web_update.status()
        self.assertTrue(result["update_available"])
        self.assertEqual(result["current"], head)
        self.assertEqual(result["deployed"], older)


if __name__ == "__main__":
    unittest.main()
