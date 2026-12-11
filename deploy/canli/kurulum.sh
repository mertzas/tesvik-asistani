#!/usr/bin/env bash
# First install / re-run on a fresh Ubuntu 22.04+/24.04 server. Idempotent: safe to run again.
#   bash /opt/tesvik/canli/kurulum.sh <alan-adi>
# Expects /opt/tesvik/kod (source) and /opt/tesvik/canli/veri/tesvikler.db (from veri_hazirla.py).
set -euo pipefail

ALAN_ADI="${1:?kullanim: kurulum.sh <alan-adi>}"
KOK=/opt/tesvik
CANLI="$KOK/canli"
cd "$CANLI"

adim() { printf '\n== %s\n' "$*"; }

adim "on kosullar"
test -f "$KOK/kod/Dockerfile.prod" || { echo "HATA: $KOK/kod yok"; exit 1; }
test -f "$CANLI/veri/tesvikler.db" || { echo "HATA: veri/tesvikler.db yok (veri_hazirla.py)"; exit 1; }

adim "swap (1 GB makinede derleme icin)"
if ! swapon --show | grep -q .; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
swapon --show

adim "docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
docker --version
docker compose version

adim "guvenlik duvari"
if command -v ufw >/dev/null; then
  ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
  ufw status | head -8
fi

adim ".env"
if [ ! -f .env ]; then
  sed -e "s/__URETILECEK__/$(openssl rand -hex 32)/" -e "s/__ALAN_ADI__/$ALAN_ADI/g" env.canli.ornek > .env
  chmod 600 .env
  echo ".env olusturuldu"
else
  echo ".env zaten var, dokunulmadi"
fi

mkdir -p veri yedek letsencrypt certbot-www

adim "sertifika"
if [ ! -f "letsencrypt/live/$ALAN_ADI/fullchain.pem" ]; then
  cp nginx/ilk.conf nginx/aktif.conf
  docker compose up -d --no-deps nginx
  sleep 2
  # No e-mail is registered with Let's Encrypt (no personal data leaves the server).
  docker compose --profile araclar run --rm certbot certonly --webroot -w /var/www/certbot \
    -d "$ALAN_ADI" --agree-tos --register-unsafely-without-email --non-interactive
fi
test -f "letsencrypt/live/$ALAN_ADI/fullchain.pem"

adim "uygulama"
sed "s/__ALAN_ADI__/$ALAN_ADI/g" nginx/tam.conf.sablon > nginx/aktif.conf
docker compose build web
docker compose up -d
docker compose exec -T nginx nginx -t
docker compose exec -T nginx nginx -s reload

adim "zamanlanmis isler"
cat > /etc/cron.d/tesvik <<CRON
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
15 3 * * * root bash $CANLI/yedek.sh >> $CANLI/yedek/yedek.log 2>&1
30 4 * * * root cd $CANLI && docker compose --profile araclar run --rm certbot renew --quiet && docker compose exec -T nginx nginx -s reload
CRON
chmod 644 /etc/cron.d/tesvik

adim "saglik"
for i in $(seq 1 30); do
  if curl -fsS "https://$ALAN_ADI/health" >/dev/null 2>&1; then break; fi
  sleep 3
done
curl -fsS "https://$ALAN_ADI/health"; echo
docker compose ps
free -m
