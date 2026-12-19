# caMpus dAy on your own server (local domain) – with your existing data

Three steps: **(1)** copy the data out of the Codespace, **(2)** install on your server, **(3)** point your local domain at it.
Everything (students, staff, fees, receipts, photos, logos, competitions, exams) is in one database file – nothing else to copy.

---

## Quickest way: one file with the application and your data

In the Codespace:

```bash
git pull
npm run bundle
```

This makes `backups/campus-day-bundle-YYYYMMDD-HHMM.tar.gz` – the current application **plus all your data** plus an installer.
Download it (Explorer › backups › right-click › Download), copy it to the server and run:

```bash
tar xzf campus-day-bundle-YYYYMMDD-HHMM.tar.gz
cd campus-day
sudo bash install.sh erp.school.lan          # add --http for plain http, or use the server IP instead of a name
```

Then do step 3 below (the local domain). The sections below explain the same thing step by step.

---

## 1. Export your data (in the Codespace you use today)

```bash
git pull
npm run db:export
```

This writes `backups/campus-day-YYYYMMDD-HHMM.dump`. In the Explorer on the left open **backups**, right-click the file › **Download**.
Keep this file private – it holds every student's details. It is never added to git.

> Do the export right before you switch over, and stop entering data in the Codespace afterwards – later entries would not be in the copy.

## 2. Install on your server

**What you need:** a machine that stays on in the school – an old PC / mini PC / office server with **Ubuntu 22.04 or 24.04**,
at least **2 GB RAM** and 20 GB disk, connected to the school network with a **fixed IP** (set it in the router, e.g. `192.168.1.20`).

Copy the downloaded `.dump` file to the server (USB stick, or `scp campus-day-*.dump user@192.168.1.20:~`), then on the server:

```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/mahendranveerapandiyan/silambam-erp.git
cd silambam-erp
sudo bash deploy/setup.sh erp.school.lan --restore ~/campus-day-YYYYMMDD-HHMM.dump
```

- `erp.school.lan` is the address people will type – choose your own (e.g. `erp.lingam.lan`, or just the IP `192.168.1.20`).
- The script installs Docker, builds the app, starts the database, **loads your data**, applies any newer database changes,
  and sets up nightly backups (02:00, kept 14 days in `deploy/backups`).
- Log in with your **usual user names and passwords** (everyone has to log in again once).

### Secure (https) or plain (http)?

| | How | On the PCs / phones |
|---|---|---|
| **https** (default for a local name) | as above | the browser warns once – trust the school certificate (below) |
| **http** (simplest) | add `--http`: `sudo bash deploy/setup.sh erp.school.lan --http --restore ~/campus-day.dump` | no warning; traffic is not encrypted on the network |

Phone notifications (web push) and the camera QR scanner need **https**.

**Trust the school certificate (https)** – once per device:

```bash
cd silambam-erp/deploy && sudo docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt ./school-root.crt
```

Copy `school-root.crt` to each device and install it as a trusted root certificate
(Windows: double-click › Install › *Local Machine* › *Trusted Root Certification Authorities*;
Android: Settings › Security › Encryption & credentials › Install a certificate › CA certificate;
iPhone: open the file, install the profile, then Settings › General › About › Certificate Trust Settings › turn it on).

## 3. Make the local domain work

Pick **one**:

- **Router (best):** in the router's admin page find *DNS*, *Local DNS* or *Static DNS / Host names* and add
  `erp.school.lan → 192.168.1.20`. Every device on the Wi-Fi then finds it.
- **Each PC:** add a line `192.168.1.20  erp.school.lan` to the *hosts* file
  (Windows: `C:\Windows\System32\drivers\etc\hosts` – open Notepad as administrator; Linux/Mac: `/etc/hosts`).
- **No domain:** use the IP itself – install with `sudo bash deploy/setup.sh 192.168.1.20 --restore …` and open `https://192.168.1.20`.

Open `https://erp.school.lan` (or `http://…` with `--http`).

## Everyday use

| Task | Command (in the `silambam-erp` folder) |
|---|---|
| Update to the latest version (backs up first, keeps data) | `sudo bash deploy/deploy.sh` |
| Backup now | `cd deploy && sudo docker compose exec backup sh /backup.sh` |
| Restore a backup / load a newer export | `sudo bash deploy/restore.sh deploy/backups/silambam-YYYYMMDD-HHMM.dump` |
| Status / logs | `cd deploy && sudo docker compose ps` · `sudo docker compose logs -f app` |
| Restart | `cd deploy && sudo docker compose restart` |

**Keep a copy off the server:** copy `deploy/backups/` to a USB drive or another PC every week – a disk failure would otherwise take the data with it.

## Windows server instead of Ubuntu

Install **WSL 2** (PowerShell as administrator: `wsl --install -d Ubuntu-24.04`, restart), open *Ubuntu* from the Start menu and run the
commands of step 2 there. Then forward the ports from Windows to WSL (PowerShell as administrator; replace the WSL IP from `wsl hostname -I`):

```powershell
netsh interface portproxy add v4tov4 listenport=443 connectaddress=<WSL-IP> connectport=443
netsh interface portproxy add v4tov4 listenport=80  connectaddress=<WSL-IP> connectport=80
netsh advfirewall firewall add rule name="caMpus dAy" dir=in action=allow protocol=TCP localport=80,443
```

## Want it reachable from home too?

The same install works on the internet: use a public domain (`erp.yourschool.in`) on a cloud server – see `DEPLOY.md` – or expose
the school server through your router / a tunnel. A public domain gets a normal certificate automatically (no warnings).
