#!/usr/bin/env bash
# Daily SQLite backup (cron 03:15). Uses the online backup API inside the web container, so the copy is
# consistent while the app keeps writing. Keeps 14 days; each copy is integrity-checked before it counts.
set -euo pipefail
CANLI=/opt/tesvik/canli
cd "$CANLI"
ZAMAN=$(date +%Y%m%d_%H%M%S)
# Rekortiv-shared install uses docker-compose.rekortiv.yml (set in /etc/cron.d/tesvik).
COMPOSE="${TESVIK_COMPOSE:-docker-compose.yml}"
docker compose -f "$COMPOSE" exec -T web python - <<'PY'
import sqlite3
s = sqlite3.connect("/app/data/tesvikler.db")
d = sqlite3.connect("/app/data/.yedek_tmp.db")
s.backup(d)
assert d.execute("PRAGMA integrity_check").fetchone()[0] == "ok", "integrity_check FAILED"
d.close(); s.close()
PY
mv veri/.yedek_tmp.db "yedek/tesvikler_$ZAMAN.db"
gzip -f "yedek/tesvikler_$ZAMAN.db"
find yedek -name 'tesvikler_*.db.gz' -mtime +14 -delete
echo "$(date -Is) yedek tamam: yedek/tesvikler_$ZAMAN.db.gz ($(du -h "yedek/tesvikler_$ZAMAN.db.gz" | cut -f1))"
