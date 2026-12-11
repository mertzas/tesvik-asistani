# Canlı dağıtım (tek küçük sunucu)

SQLite + tek uvicorn işçisi + nginx + Let's Encrypt. Gerekçe `docker-compose.yml` başında.

## İlk kurulum
```bash
# yerelde (proje kökünden)
python deploy/canli/veri_hazirla.py          # hesapsız canlı DB -> deploy/canli/paket/tesvikler.db
python deploy/canli/paketle.py               # -> deploy/canli/paket/tesvik_canli.tar.gz
scp deploy/canli/paket/tesvik_canli.tar.gz root@SUNUCU:/root/
# sunucuda
mkdir -p /opt/tesvik && tar -xzf /root/tesvik_canli.tar.gz -C /opt/tesvik
bash /opt/tesvik/canli/kurulum.sh ALAN.ADI
```
DNS A kaydı sunucuya bakmadan sertifika alınamaz (Cloudflare'de proxy KAPALI / "DNS only").

## Kod güncelleme (veriye dokunmadan)
```bash
python deploy/canli/paketle.py   # veri dosyası pakete girer ama aşağıda AÇILMAZ
scp deploy/canli/paket/tesvik_canli.tar.gz root@SUNUCU:/root/
ssh root@SUNUCU 'cd /opt/tesvik && rm -rf kod && tar -xzf /root/tesvik_canli.tar.gz kod canli/docker-compose.yml canli/nginx canli/yedek.sh canli/kurulum.sh \
  && cd canli && bash yedek.sh && docker compose build web && docker compose up -d web'
```
Canlı veritabanı `canli/veri/` altındadır; paketteki `canli/veri/tesvikler.db` güncellemede açılmaz (yukarıdaki
listede yok). Veri betikleri (`scripts/fix_veri_*`) canlıda `docker compose exec web python -m scripts...` ile koşulur.

## İşletim
- Yedek: her gün 03:15 `canli/yedek/` (14 gün). Geri yükleme: `docker compose stop web`, `.db.gz` aç →
  `veri/tesvikler.db`, `docker compose start web`.
- Sertifika: her gün 04:30 `certbot renew` + nginx reload (`/etc/cron.d/tesvik`).
- Günlük: `docker compose logs --tail=100 web`.
