#!/usr/bin/env bash
# One-time install on a fresh Ubuntu/Debian server. Run from the repository folder:
#   sudo bash deploy/setup.sh                       # asks for the domain
#   sudo bash deploy/setup.sh erp.myschool.in       # or pass it
#   sudo bash deploy/setup.sh "" --demo             # free <ip>.sslip.io address + demo data
#   sudo bash deploy/setup.sh erp.school.lan --restore ~/campus-day.dump   # local (LAN) domain + your existing data
#   add --http to serve plain http (no certificate) on a local network
# A local domain (.lan .local .home .internal, a name without dots, or an IP) gets a certificate from Caddy's
# own local authority instead of Let's Encrypt (see LOCAL_HOSTING.md to trust it on the PCs).
set -euo pipefail
DOMAIN_ARG="${1:-}"
DEMO=""; RESTORE=""; HTTP=""
shift || true
while [ $# -gt 0 ]; do
  case "$1" in
    --demo) DEMO="--demo" ;;
    --restore) RESTORE="$(realpath "${2:?--restore needs the .dump file}")"; shift ;;
    --http) HTTP=1 ;;
  esac
  shift
done
[ -z "$RESTORE" ] || [ -f "$RESTORE" ] || { echo "No such file: $RESTORE"; exit 1; }
cd "$(dirname "$0")"
[ "$(id -u)" = 0 ] || { echo "Please run with sudo."; exit 1; }

# 1. swap (lets the app build on 1 GB servers)
if [ "$(swapon --show | wc -l)" = 0 ]; then
  echo ">> Adding 2 GB swap"
  if { [ -f /swapfile ] || fallocate -l 2G /swapfile; } && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile 2>/dev/null; then
    grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  else
    rm -f /swapfile; echo "   (could not add swap – fine on a machine with 2 GB RAM or more)"
  fi
fi

# 2. Docker
if ! command -v docker >/dev/null; then
  echo ">> Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi

# 3. firewall (if ufw is present)
if command -v ufw >/dev/null; then
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
fi

# 4. settings
if [ ! -f .env ]; then
  DOMAIN="$DOMAIN_ARG"
  if [ -z "$DOMAIN" ] && [ -t 0 ]; then
    read -rp "Domain for the app (e.g. erp.myschool.in). Leave empty to use a free <server-ip>.sslip.io address: " DOMAIN
  fi
  if [ -z "$DOMAIN" ]; then
    IP="$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')"
    DOMAIN="${IP//./-}.sslip.io"
  fi
  # local network names cannot get a Let's Encrypt certificate: Caddy's own local authority, or plain http
  CADDY_TLS=""; COOKIE_SECURE=""
  if [ -n "$HTTP" ]; then DOMAIN="http://${DOMAIN#http://}"; COOKIE_SECURE=false
  elif [[ "$DOMAIN" =~ ^[0-9.]+$ || "$DOMAIN" =~ \.(lan|local|home|internal|intranet|localdomain)$ || "$DOMAIN" != *.* ]]; then CADDY_TLS="tls internal"; fi
  cat > .env <<ENV
DOMAIN=$DOMAIN
CADDY_TLS="$CADDY_TLS"
COOKIE_SECURE=$COOKIE_SECURE
DB_PASSWORD=$(openssl rand -hex 24)
SESSION_SECRET=$(openssl rand -hex 32)
TZ=Asia/Kolkata
BACKUP_KEEP_DAYS=14
BACKUP_TIME="0 2 * * *"
ENV
  chmod 600 .env
  echo ">> Wrote deploy/.env (keep it private; it holds the passwords)"
fi
mkdir -p backups
set -a; . ./.env; set +a

# 5. start everything
echo ">> Building and starting (first build takes a few minutes)"
docker compose up -d --build
echo ">> Waiting for the database"
until docker compose exec -T db pg_isready -U silambam >/dev/null 2>&1; do sleep 2; done
if [ -n "$RESTORE" ]; then
  echo ">> Loading your data from $(basename "$RESTORE")"
  docker compose exec -T db pg_restore -U silambam -d silambam --no-owner --no-privileges < "$RESTORE" || echo "(pg_restore reported warnings – usually harmless; check the app)"
  docker compose exec -T app node scripts/migrate.mjs
else
  docker compose exec -T app node scripts/migrate.mjs
  docker compose exec -T app node scripts/seed.mjs $DEMO || echo "(already seeded - skipped)"
fi

echo
echo "=========================================================="
case "$DOMAIN" in http://*) echo " caMpus dAy is running at:  $DOMAIN" ;; *) echo " caMpus dAy is running at:  https://$DOMAIN" ;; esac
if [ -n "$RESTORE" ]; then echo " Your data is loaded – log in with your usual user names and passwords."; else echo " First login: admin / admin123  (you will be asked to change it)"; fi
echo " Backups: deploy/backups (daily at 02:00, kept $BACKUP_KEEP_DAYS days)"
echo " Update later with: sudo bash deploy/deploy.sh"
echo "=========================================================="
