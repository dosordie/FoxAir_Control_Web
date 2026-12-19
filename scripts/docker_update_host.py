"""Install and run the systemd helper for a single local Compose installation."""

import argparse
import fcntl
import json
import os
import shutil
import stat
import subprocess
import tempfile
from contextlib import contextmanager
from pathlib import Path

from backend.docker_update_request import DIRECTORY
from backend.releases import latest, newer

CONFIG = Path("/etc/foxair-docker-update")
HELPER = Path("/usr/local/lib/foxair-docker-update")
UNIT = "foxair-docker-update"
SERVICE = "foxair-web"
REGISTRY = "ghcr.io/dosordie/foxair-control-web"
LOCAL_IMAGE = "foxair-web-update:initial"
UPDATE_ERRORS = (
    OSError,
    ValueError,
    RuntimeError,
    subprocess.SubprocessError,
    KeyError,
)


def command(*args, timeout=30, capture=False, env=None, cwd=None):
    return subprocess.run(
        args,
        check=True,
        timeout=timeout,
        text=True,
        capture_output=capture,
        env=env,
        cwd=cwd,
    ).stdout


def replace(path, text):
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as file:
        temporary = Path(file.name)
        try:
            file.write(text)
            file.flush()
            temporary.chmod(0o644)
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


@contextmanager
def locked():
    CONFIG.mkdir(exist_ok=True, mode=0o755)
    with (CONFIG / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def compose(config, *args, managed=True, capture=False, image="", timeout=30):
    path = Path(config["compose"])
    files = ("-f", str(CONFIG / "compose.yaml")) if managed else ()
    return command(
        config["docker"],
        "compose",
        "--project-directory",
        str(path.parent),
        "-p",
        config["project"],
        "-f",
        str(path),
        *files,
        *args,
        capture=capture,
        timeout=timeout,
        cwd=path.parent,
        env={**os.environ, "FOXAIR_UPDATE_IMAGE": image},
    )


def inspect(config, image):
    return json.loads(
        command(config["docker"], "image", "inspect", image, capture=True)
    )[0]


def container(config, managed=True):
    cid = compose(config, "ps", "-aq", SERVICE, managed=managed, capture=True).strip()
    if not cid or "\n" in cid:
        raise RuntimeError(
            "Genau ein vorhandener Compose-Dienst foxair-web ist erforderlich"
        )
    return json.loads(command(config["docker"], "inspect", cid, capture=True))[0]


def pin(image):
    replace(
        CONFIG / "compose.yaml",
        json.dumps(
            {
                "services": {
                    SERVICE: {
                        "image": "${FOXAIR_UPDATE_IMAGE:-" + image + "}",
                        "volumes": [
                            f"{DIRECTORY}:{DIRECTORY}:ro",
                            f"{DIRECTORY}/requests:{DIRECTORY}/requests:rw",
                        ],
                    }
                },
            }
        ),
    )


def pinned():
    image = json.loads((CONFIG / "compose.yaml").read_text())["services"][SERVICE][
        "image"
    ]
    return image.removeprefix("${FOXAIR_UPDATE_IMAGE:-").removesuffix("}")


def activate(config, image, image_id):
    compose(
        config,
        "up",
        "-d",
        "--no-deps",
        "--pull",
        "never",
        "--wait",
        "--wait-timeout",
        "90",
        SERVICE,
        image=image,
        timeout=140,
    )
    active = container(config)
    if (
        active["Image"] != image_id
        or active["State"].get("Health", {}).get("Status") != "healthy"
    ):
        raise RuntimeError("Image oder Gesundheitsprüfung stimmt nicht")


def apply_release(config, digest):
    release = latest(force=True)
    if not release or release["image_digest"].encode("ascii") != digest:
        raise RuntimeError("Das angeforderte Release ist nicht mehr verfügbar")
    previous = pinned()
    prior = inspect(config, previous)
    image = f"{REGISTRY}@{release['image_digest']}"
    if previous == image:
        activate(config, previous, prior["Id"])
        return "success"
    old_labels = prior["Config"]["Labels"] or {}
    old_version = old_labels.get("org.opencontainers.image.version", "")
    old_revision = old_labels.get("org.opencontainers.image.revision")
    if not newer(release["version"], old_version) and not (
        release["version"] == old_version and release["source_commit"] != old_revision
    ):
        raise RuntimeError("Kein neueres freigegebenes Release verfügbar")
    command(config["docker"], "pull", image, timeout=600)
    target = inspect(config, image)
    labels = target["Config"]["Labels"] or {}
    if (
        labels.get("org.opencontainers.image.version") != release["version"]
        or labels.get("org.opencontainers.image.revision") != release["source_commit"]
    ):
        raise RuntimeError("Docker-Image stimmt nicht mit dem Release überein")
    try:
        activate(config, image, target["Id"])
        pin(image)
        return "success"
    except UPDATE_ERRORS as error:
        print(f"Installation fehlgeschlagen: {error}", flush=True)
        try:
            activate(config, previous, prior["Id"])
            return "rolled_back"
        except UPDATE_ERRORS as rollback_error:
            print(f"Wiederherstellung fehlgeschlagen: {rollback_error}", flush=True)
            return "rollback_failed"


def run():
    with locked():
        request = DIRECTORY / "requests/pending"
        if not request.exists() and not request.is_symlink():
            return
        outcome = "failed"
        replace(DIRECTORY / "status", "running")
        try:
            fd = os.open(request, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as file:
                if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
                    raise ValueError("Ungültige Update-Anforderung")
                digest = file.read(72)
            outcome = apply_release(
                json.loads((CONFIG / "config.json").read_text()), digest
            )
        except UPDATE_ERRORS as error:
            print(f"Update fehlgeschlagen: {error}", flush=True)
        finally:
            replace(DIRECTORY / "status", outcome)
            request.unlink(missing_ok=True)


def install(args):
    docker = shutil.which("docker")
    if not docker:
        raise RuntimeError("Docker wurde nicht gefunden")
    path = args.compose.resolve(strict=True)
    # Respect the exact Compose project already selected by the administrator.
    selector = ["-p", args.project] if args.project else []
    model = json.loads(
        command(
            docker,
            "compose",
            "-f",
            str(path),
            *selector,
            "config",
            "--format",
            "json",
            capture=True,
            cwd=path.parent,
        )
    )
    config = {"docker": docker, "compose": str(path), "project": model["name"]}
    with locked():
        current = container(config, managed=False)
        old_image = inspect(config, current["Image"])
        reference = next(
            (
                ref
                for ref in old_image.get("RepoDigests") or []
                if ref.startswith(REGISTRY + "@")
            ),
            None,
        )
        if reference is None:
            command(docker, "image", "tag", current["Image"], LOCAL_IMAGE)
            reference = LOCAL_IMAGE
        target = inspect(config, args.image) if args.image else old_image
        DIRECTORY.mkdir(parents=True, exist_ok=True)
        requests = DIRECTORY / "requests"
        requests.mkdir(exist_ok=True)
        os.chown(requests, 0, 10001)
        requests.chmod(0o2770)
        replace(CONFIG / "config.json", json.dumps(config))
        pin(reference)
        initial = args.image or reference
        try:
            activate(config, initial, target["Id"])
            pin(initial)
        except UPDATE_ERRORS:
            activate(config, reference, old_image["Id"])
            raise

        source = Path(__file__).resolve().parents[1]
        for name in (
            "scripts/docker_update_host.py",
            "backend/docker_update_request.py",
            "backend/releases.py",
            "backend/build_info.py",
        ):
            destination = HELPER / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            replace(destination, (source / name).read_text())
        for suffix in ("path", "service"):
            name = f"{UNIT}.{suffix}"
            replace(
                Path("/etc/systemd/system") / name,
                (source / "deploy" / name).read_text(),
            )
        command("systemctl", "daemon-reload")
    command("systemctl", "enable", "--now", f"{UNIT}.path")
    if not (DIRECTORY / "status").exists():
        replace(DIRECTORY / "status", "idle")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    setup = actions.add_parser("install")
    setup.add_argument("compose", type=Path)
    setup.add_argument("--project")
    setup.add_argument(
        "--image", help="Bereits lokal vorhandenes Image für die Ersteinrichtung"
    )
    actions.add_parser("run")
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error("Auf dem Docker-Host als root starten")
    if args.action == "install":
        install(args)
    else:
        run()


if __name__ == "__main__":
    main()
