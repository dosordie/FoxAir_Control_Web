# Docker / Portainer – vorbereitete Installation

> **Beta / Entwicklung auf `work`:** Die Vorbereitungen aus Draft-PR #10 sind enthalten.
> Das öffentliche Image steht als `ghcr.io/dosordie/foxair-control-web:latest` bereit.
> Diese Anleitung allein führt kein Update der bestehenden Linux-Installation aus.

## Architektur

Ein Container enthält das Python-Backend (FastAPI/Uvicorn) und die von Node.js
gebauten Vue-Dateien. Node.js wird nur beim Image-Build verwendet. Es ist **kein**
zweiter Nginx-Container erforderlich. Dieselbe WebApp besitzt im Container ihre
eigenen Cloud-/LTE-/Modbus-Verbindungen; es besteht **keine** Verbindung zur
geplanten Windows-Desktop-Bridge (Issue #8).

- Containerprozess: Python 3.12, Port 8081, UID/GID 10001, kein Root
- Zustand: `/var/lib/foxair-web` (`FOXAIR_STATE_DIR`), benanntes Docker-Volume
- Health: `GET /api/health`
- Standard-Portfreigabe: nur `127.0.0.1:8081` auf dem Docker-Host
- Start: `python -m backend.server --host 0.0.0.0 --port 8081` innerhalb des Containers
- Keine Docker-Socket-Mounts und kein privilegierter Container

## Installation über GHCR und Compose

Sobald das öffentliche Image aus einem GitHub-Release verfügbar ist:

1. `compose.yaml` und optional `.env.example` als `.env` auf den Docker-Host kopieren.
2. Ggf. feste Image-Version in `FOXAIR_IMAGE=ghcr.io/dosordie/foxair-control-web:<VERSION>` setzen.
3. `docker compose pull && docker compose up -d` ausführen.
4. Auf dem Docker-Host `curl -fsS http://127.0.0.1:8081/api/health` prüfen.
5. Für den Netzwerkzugriff HTTPS und einen authentifizierenden Reverse Proxy konfigurieren.
6. WebApp öffnen. Bei einer frischen Installation erscheint die Ersteinrichtung.
   Den privaten einmaligen Code lokal abrufen:

   ```bash
   docker compose exec foxair-web python -m backend.setup
   ```

   Code und ein neues, mindestens zwölf Zeichen langes Passwort in der GUI eingeben.
   Vorhandene Konten werden erhalten; es gibt kein gemeinsames Standardpasswort.
   Der Code wird anschließend entwertet, danach normal anmelden.

**Achtung:** Gastzugriff auf Messwerte kann in der WebApp erlaubt sein. HTTP
nicht ungeschützt ins Internet stellen. Admin-/Schreibfunktionen benötigen
HTTPS oder einen zulässigen lokalen Loopback-Kontext. Der interne
`127.0.0.1`-Port eines Containers ist **nicht** derselbe wie das Host-Loopback.

### Reverse Proxy auf anderem Rechner

Wenn Nginx/Authelia auf einem anderen Host laufen, bindet die Standard-Compose-Datei
**nicht** ans LAN. In der Host-`.env` oder bei Portainer unter Stack-Variablen:

```dotenv
FOXAIR_BIND_IP=192.0.2.10
FOXAIR_HTTP_PORT=8081
```

`192.0.2.10` ist **nur ein Dokumentationsplatzhalter**; durch die private
IP-Adresse des Docker-Hosts ersetzen. Die Host-Firewall muss den Port
auf die Reverse-Proxy-IP begrenzen. Nicht nur auf `0.0.0.0` stellen.
TLS/Authelia und (bei Nutzung) Trusted-Proxy-SSO nach `docs/DEPLOYMENT.md`
konfigurieren.

### Portainer

In **Stacks** die Compose-Datei aus diesem Repository übernehmen (oder ein
Git-Repository-Stack verwenden) und die obigen Variablen setzen.
Portainer muss das Image von `ghcr.io` ziehen können. Öffentliche GHCR-Images
benötigen dafür keine GitHub-Anmeldung. Bei privaten Paketen sind passende
Registry-Zugangsdaten erforderlich. Vor dem ersten Release kann Portainer das
oben genannte Image noch nicht beziehen.

## Lokales Image bauen

Der Frontend-Build benötigt den aus dem **gepinnten**
`data/upstream.json`-Commit von `dosordie/FoxAir_Control` exportierten
`frontend/public/cloud_catalog.json`. Diese Datei ist absichtlich nicht
eingecheckt. Die Docker-CI erzeugt sie automatisch. Für einen lokalen Build:

```bash
git clone https://github.com/dosordie/FoxAir_Control_Web.git
cd FoxAir_Control_Web
git switch work # Entwicklungsstand; später einen freigegebenen Release-Tag verwenden.
git clone https://github.com/dosordie/FoxAir_Control.git upstream
python3 - <<'PY'
import json, subprocess
ref = json.load(open('data/upstream.json'))['ref']
subprocess.run(['git', '-C', 'upstream', 'checkout', '--detach', ref], check=True)
PY
python3 scripts/export_cloud_catalog.py upstream frontend/public/cloud_catalog.json
docker build --build-arg FOXAIR_VERSION="$(cat VERSION)" --build-arg FOXAIR_SOURCE_SHA="$(git rev-parse HEAD)" --build-arg FOXAIR_BUILD_CHANNEL=work -t foxair-web:local .
```

Danach für die lokale Compose-Installation `FOXAIR_IMAGE=foxair-web:local`
setzen und `docker compose up -d` starten. Das Dockerfile bricht bewusst ab,
wenn der exportierte Cloud-Katalog fehlt; es verwendet **keine unbemerkte
veraltete Katalogdatei**.

## Updates, Backup und Rollback

```bash
docker compose pull
docker compose up -d
docker compose logs --tail=100 foxair-web
```

Das benannte Volume `foxair-web-state` wird bei Image-Updates nicht ersetzt.
Den Namen des tatsächlichen Volumes mit `docker volume ls` kontrollieren;
Compose kann den Projektnamen voranstellen. Vor Updates/Restore das Volume
konsistent sichern (Container dafür anhalten). Eine vollständige Sicherung
umfasst auch Informationen, die das integrierte verschlüsselte Web-Backup
absichtlich ausschließt (z. B. Audit und Admin-Notfallkonto).

Für ein Rollback ein zuvor verwendetes versioniertes GHCR-Image als
`FOXAIR_IMAGE` setzen und neu starten. `docker compose down -v` **nicht**
verwenden – es löscht das Datenvolume.

### Updates aus der Web-App

Bei einer Neuinstallation zuerst FoxAir mit Docker Compose starten und das
Administratorkonto im Browser einrichten. Für den Update-Knopf braucht der
Docker-Host zusätzlich systemd, Python 3 und eine einmalige Einrichtung mit
Administratorrechten. Der Helfer setzt einen vorhandenen Dienst `foxair-web`
und ein FoxAir-Image ab 0.1.22 voraus.

Mit `sudo docker compose ls` den Projektnamen unter **NAME** und den Pfad unter
**CONFIG FILES** ablesen. Für den folgenden Aufruf in den Ordner der laufenden
Compose-Installation wechseln. Das Beispiel verwendet `~/foxweb/compose.yaml`
und das Projekt `foxweb`. Bei anderen Installationen beide Angaben ersetzen.

```bash
cd "$HOME/foxweb" &&
setup_dir=$(mktemp -d) &&
git clone --depth 1 --branch v0.1.23 \
  https://github.com/dosordie/FoxAir_Control_Web.git "$setup_dir" &&
sudo env PYTHONPATH="$setup_dir" python3 -B -m scripts.docker_update_host \
  install "$PWD/compose.yaml" --project foxweb &&
rm -rf -- "$setup_dir"
```

Die Einrichtung startet FoxAir kurz neu. Das vorhandene Datenvolume bleibt
erhalten. Bei einem älteren Image zuerst ein aktuelles Release-Image mit
`docker pull` laden und beim Installationsbefehl zusätzlich `--image` mit
dem vollständigen Image-Namen und Versionstag angeben. Ohne diese Angabe
verwendet der Helfer das Image des vorhandenen Containers.

Sobald ein neueres Release verfügbar ist, unter **Einstellungen** als
Administrator **Update installieren** wählen. Der Helfer lädt das freigegebene
Image und ersetzt nur `foxair-web`.
Bei einem fehlgeschlagenen Start versucht er, das vorige Image mit denselben
Daten wieder zu starten. Im Updatebereich erscheint das Ergebnis automatisch.
Die Web-App selbst benötigt keinen Zugriff auf den Docker-Socket.

Nach der Einrichtung liegt der aktuelle Image-Stand in
`/etc/foxair-docker-update/compose.yaml`. Für manuelle Compose-Eingriffe diese
Datei zusätzlich nach der ursprünglichen Compose-Datei mit `-f` angeben.
Damit bleiben der konfigurierte Updatepfad und das gewählte Image auch bei
manuellen Neustarts erhalten. Das Protokoll liegt auf der VM in
`journalctl -u foxair-docker-update.service`. Der eingerichtete Dienst verwendet
die beim Setup angegebene Compose-Datei und deren normale `.env`; Änderungen
an diesen Dateien sind Teil der Administration der VM.

## GitHub-Prüfung und Veröffentlichung

- **FoxAir Web CI** prüft Backend, Frontend und ein Container-Image mit genau demselben Frontend-Build.
- **Manual Docker verification (no publish)** prüft zusätzlich den eigenständigen Docker-Build bei Bedarf.
- **Approved immutable stable release** wird ausschließlich manuell auf `main` nach Freigabe gestartet.
  Erst nach fertigen Linux-Assets und anonymem Pull des exakten GHCR-Digests wird das Release öffentlich.
- Kein Workflow wird durch Veröffentlichung eines Releases nachträglich zum Image-Bau gestartet.
- Keine großen Images als dauerhafte Actions-Artefakte.

Details zu Manifest, Freigabe, Migration und Rollback: [RELEASES.md](RELEASES.md).

Vor öffentlicher Bereitstellung GHCR-Paketsichtbarkeit auf **Public** prüfen.
Zusätzliche Plattformen wie `linux/arm64` sind noch nicht Bestandteil
dieser ersten `linux/amd64`-Vorbereitung.

## Netzwerk, Einrichtung und noch offene Abnahmen

Der Smoke-Test prüft frische GUI-Einrichtung, nicht privilegierten Betrieb,
Healthcheck, sauberes Stoppen sowie Passwort-/Sitzungs-/Dateierhalt bei Neustart
und Container-Neuanlage mit demselben Volume. Reale Portainer-, Proxy-/SSO-,
Hardware- und Image-Update-/Rollback-Tests bleiben vor der Freigabe nötig.

Der interaktive `python -m docker.setup_admin` bleibt ein lokaler Fallback für
frische Installationen und verweigert das Überschreiben bestehender Admin-Dateien.
Bei verlorenen Zugangsdaten die lokale administrative Recovery bzw. Backups
verwenden; State-Dateien nicht pauschal löschen.

HTTPS ist für Netzwerkzugriffe erforderlich. Bei vorgeschaltetem Proxy dessen **tatsächliche TCP-Peer-IP** über FOXAIR_TRUSTED_PROXY_IPS explizit im Compose-Environment konfigurieren; keine pauschalen Netze/Client-Forwarded-For-Werte vertrauen. Für SSO gelten zusätzlich die vorhandenen eigenen Proxy-Secret-/Benutzermapping-Regeln. Ein selbst behauptetes X-Forwarded-Proto ersetzt weder lokalen Einrichtungscode noch eine vertrauenswürdige Proxy-Konfiguration.

Das Image enthält das gemeinsame Build-Manifest und meldet Version und SHA über
`/api/health`. Bei manuell verwalteten Installationen die gewünschte Version
in `FOXAIR_IMAGE` setzen und die Compose-Befehle oben ausführen. `latest` ist
eine ausdrückliche Rolling-Stable-Wahl. Ein Bind-Mount für die App-Daten muss
UID/GID 10001 gehören und darf keine bestehenden Dateien durch eine leere
Verzeichnisquelle verdecken.

**Keine Produktionskonfiguration oder Zugangsdaten ins Repository einchecken.**
