import unittest
from unittest.mock import patch

from scripts import docker_update_host as host


class DockerUpdateHostTests(unittest.TestCase):
    def setUp(self):
        self.digest = "sha256:" + "d" * 64
        self.release = {
            "version": "0.1.22",
            "source_commit": "b" * 40,
            "image_digest": self.digest,
        }
        self.old = {
            "Id": "old",
            "Config": {
                "Labels": {
                    "org.opencontainers.image.version": "0.1.21",
                    "org.opencontainers.image.revision": "a" * 40,
                }
            },
        }
        self.new = {
            "Id": "new",
            "Config": {
                "Labels": {
                    "org.opencontainers.image.version": self.release["version"],
                    "org.opencontainers.image.revision": self.release["source_commit"],
                }
            },
        }
        self.previous = host.REGISTRY + "@sha256:" + "c" * 64
        self.target = host.REGISTRY + "@" + self.digest
        self.config = {"docker": "docker"}

    def test_running_image_is_replaced_only_after_pull_and_then_pinned(self):
        with (
            patch.object(host, "latest", return_value=self.release),
            patch.object(host, "pinned", return_value=self.previous),
            patch.object(host, "inspect", side_effect=[self.old, self.new]),
            patch.object(host, "command") as command,
            patch.object(host, "activate") as activate,
            patch.object(host, "pin") as pin,
        ):
            self.assertEqual(
                host.apply_release(self.config, self.digest.encode()), "success"
            )
            command.assert_called_once_with("docker", "pull", self.target, timeout=600)
            activate.assert_called_once_with(self.config, self.target, "new")
            pin.assert_called_once_with(self.target)

    def test_unhealthy_image_restores_previous_image_without_changing_pin(self):
        with (
            patch.object(host, "latest", return_value=self.release),
            patch.object(host, "pinned", return_value=self.previous),
            patch.object(host, "inspect", side_effect=[self.old, self.new]),
            patch.object(host, "command"),
            patch.object(
                host, "activate", side_effect=[RuntimeError("unhealthy"), None]
            ) as activate,
            patch.object(host, "pin") as pin,
        ):
            self.assertEqual(
                host.apply_release(self.config, self.digest.encode()), "rolled_back"
            )
            activate.assert_called_with(self.config, self.previous, "old")
            pin.assert_not_called()

    def test_ignores_requests_for_a_digest_outside_current_release(self):
        with (
            patch.object(host, "latest", return_value=self.release),
            patch.object(host, "command") as command,
        ):
            with self.assertRaisesRegex(RuntimeError, "nicht mehr verfügbar"):
                host.apply_release(self.config, b"sha256:" + b"a" * 64)
            command.assert_not_called()
