"""File handoff to the optional Docker host updater."""

import os
import re
import tempfile
from pathlib import Path

from backend.releases import latest, newer

DIRECTORY = Path("/var/lib/foxair-docker-update")
RESULTS = {
    "success": "Update installiert.",
    "failed": "Das Update konnte nicht installiert werden.",
    "rolled_back": "Die neue Version konnte nicht starten. Die vorherige Version wurde wiederhergestellt.",
    "rollback_failed": "Update und Wiederherstellung fehlgeschlagen. Bitte die Installation auf dem Server prüfen.",
}


def available(release, build):
    return bool(
        release
        and (
            newer(release["version"], build["version"])
            or (
                release["version"] == build["version"]
                and build["build_channel"] != "release"
                and release["source_commit"] != build.get("source_commit")
            )
        )
    )


def state():
    try:
        result = (DIRECTORY / "status").read_text().strip()
    except OSError:
        return False, False, False, None
    pending = (DIRECTORY / "requests/pending").is_file()
    return True, pending, result == "running" and pending, RESULTS.get(result)


def request(build):
    installed, pending, running, _ = state()
    if not installed:
        raise RuntimeError("Update-Hilfsdienst noch nicht eingerichtet")
    if pending or running:
        raise RuntimeError("Update läuft bereits")
    release = latest(force=True)
    if not available(release, build):
        raise RuntimeError("Kein neueres freigegebenes Release verfügbar")
    digest = release["image_digest"]
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise RuntimeError("Release enthält kein gültiges Docker-Image")
    requests = DIRECTORY / "requests"
    try:
        with tempfile.NamedTemporaryFile(dir=requests, prefix=".request-") as job:
            job.write(digest.encode("ascii"))
            job.flush()
            os.link(job.name, requests / "pending")
    except FileExistsError:
        raise RuntimeError("Update läuft bereits") from None
    except OSError:
        raise RuntimeError("Update-Anforderung konnte nicht übergeben werden") from None
    return {"requested": True}
