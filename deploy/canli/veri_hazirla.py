"""Builds the live database from the development one: same curated programme data, no accounts.

Every table that belongs to an organisation or user (has an org_id or user_id column) plus
organizations/users themselves is emptied. Programme tables (tesvikler, tesvik_cagrilari, kurum_iletisim,
il_* müdürlükleri, benchmarks, prices …) are kept. The source file is only read (SQLite backup API).

    python deploy/canli/veri_hazirla.py                 # -> deploy/canli/paket/tesvikler.db
    python deploy/canli/veri_hazirla.py --kaynak X --hedef Y
    python deploy/canli/veri_hazirla.py --self-test
"""
from __future__ import annotations

import argparse
import sqlite3
import sys
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

KOK = Path(__file__).resolve().parents[2]
VARSAYILAN_KAYNAK = KOK / "data" / "tesvikler.db"
VARSAYILAN_HEDEF = Path(__file__).resolve().parent / "paket" / "tesvikler.db"
HER_ZAMAN_BOSALT = ("users", "organizations")
KISI_SUTUNLARI = ("org_id", "user_id")
# Must survive: the app is useless without them.
KORUNMASI_GEREKEN = ("tesvikler", "alembic_version")


def tablolar(c: sqlite3.Connection) -> list[str]:
    return [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]


def kisisel_tablolar(c: sqlite3.Connection) -> list[str]:
    """Tables with org_id/user_id, plus every table that references one of them through a foreign key,
    transitively (cilek_sensor_okumalari → cilek_parseller → organizations carries no org_id itself)."""
    hepsi = tablolar(c)
    secili = set()
    for t in hepsi:
        sutunlar = {r[1] for r in c.execute(f'PRAGMA table_info("{t}")')}
        if t in HER_ZAMAN_BOSALT or sutunlar & set(KISI_SUTUNLARI):
            secili.add(t)
    hedefler = {t: {r[2] for r in c.execute(f'PRAGMA foreign_key_list("{t}")')} for t in hepsi}
    degisti = True
    while degisti:
        degisti = False
        for t, refs in hedefler.items():
            if t not in secili and refs & secili:
                secili.add(t); degisti = True
    return sorted(secili)


def sayim(c: sqlite3.Connection) -> dict[str, int]:
    return {t: c.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tablolar(c)}


def hazirla(kaynak: Path, hedef: Path) -> dict:
    if not kaynak.is_file():
        raise FileNotFoundError(kaynak)
    hedef.parent.mkdir(parents=True, exist_ok=True)
    if hedef.exists():
        hedef.unlink()
    src = sqlite3.connect(f"file:{kaynak}?mode=ro", uri=True)
    dst = sqlite3.connect(hedef)
    src.backup(dst)
    src.close()
    once = sayim(dst)
    silinecek = kisisel_tablolar(dst)
    dst.execute("PRAGMA foreign_keys=OFF")
    for t in silinecek:
        dst.execute(f'DELETE FROM "{t}"')
    dst.commit()
    dst.execute("VACUUM")
    sonra = sayim(dst)
    butunluk = dst.execute("PRAGMA integrity_check").fetchone()[0]
    surum = dst.execute("SELECT version_num FROM alembic_version").fetchone()
    dst.close()
    for t in KORUNMASI_GEREKEN:
        if sonra.get(t, 0) == 0:
            raise RuntimeError(f"{t} boş kaldı — hedef dosya kullanılamaz")
    if butunluk != "ok":
        raise RuntimeError(f"integrity_check: {butunluk}")
    if any(sonra[t] for t in silinecek):
        raise RuntimeError("kişisel tablo boşalmadı")
    return {"silinen_tablolar": silinecek, "once": once, "sonra": sonra, "alembic": surum[0] if surum else None,
            "boyut_kb": round(hedef.stat().st_size / 1024)}


def self_test() -> int:
    testler, gecen = [], 0
    with tempfile.TemporaryDirectory() as t:
        k, h = Path(t) / "k.db", Path(t) / "h.db"
        c = sqlite3.connect(k)
        c.executescript("""
            CREATE TABLE alembic_version(version_num TEXT);  INSERT INTO alembic_version VALUES('abc');
            CREATE TABLE organizations(id TEXT, name TEXT);   INSERT INTO organizations VALUES('o1','Ali Ltd');
            CREATE TABLE users(id TEXT, email TEXT, org_id TEXT); INSERT INTO users VALUES('u1','a@b.c','o1');
            CREATE TABLE queries(id TEXT, org_id TEXT, question TEXT); INSERT INTO queries VALUES('q','o1','x');
            CREATE TABLE hesap_belirtecleri(id TEXT, user_id TEXT); INSERT INTO hesap_belirtecleri VALUES('b','u1');
            CREATE TABLE cilek_parseller(id INTEGER PRIMARY KEY, org_id TEXT); INSERT INTO cilek_parseller VALUES(1,'o1');
            CREATE TABLE cilek_hasat(id INT, parsel_id INT REFERENCES cilek_parseller(id)); INSERT INTO cilek_hasat VALUES(1,1);
            CREATE TABLE cilek_hasat_not(id INT, hasat_id INT REFERENCES cilek_hasat(id)); INSERT INTO cilek_hasat_not VALUES(1,1);
            CREATE TABLE tesvikler(id INT, baslik TEXT); INSERT INTO tesvikler VALUES(1,'A'),(2,'B');
            CREATE TABLE tesvik_cagrilari(id INT, tesvik_id INT); INSERT INTO tesvik_cagrilari VALUES(1,1);
        """)
        c.commit(); c.close()
        once_bayt = k.read_bytes()
        r = hazirla(k, h)
        testler += [
            ("kişisel tablolar bulundu (FK zinciri dahil)", lambda: r["silinen_tablolar"] == sorted(
                ["cilek_hasat", "cilek_hasat_not", "cilek_parseller", "hesap_belirtecleri", "organizations", "queries", "users"])),
            ("kişisel tablolar boş", lambda: all(r["sonra"][x] == 0 for x in r["silinen_tablolar"])),
            ("program verisi korundu", lambda: r["sonra"]["tesvikler"] == 2 and r["sonra"]["tesvik_cagrilari"] == 1),
            ("alembic sürümü korundu", lambda: r["alembic"] == "abc"),
            ("kaynak dosya değişmedi", lambda: k.read_bytes() == once_bayt),
            ("e-posta hedefte yok", lambda: b"a@b.c" not in h.read_bytes()),
        ]
        bos = Path(t) / "bos.db"
        c = sqlite3.connect(bos); c.executescript("CREATE TABLE alembic_version(version_num TEXT); INSERT INTO alembic_version VALUES('x'); CREATE TABLE tesvikler(id INT);"); c.close()
        def bos_reddedilir():
            try:
                hazirla(bos, Path(t) / "h2.db"); return False
            except RuntimeError:
                return True
        testler.append(("boş tesvikler reddedilir", bos_reddedilir))
        testler.append(("eksik kaynak hata verir", lambda: _hata_verir(lambda: hazirla(Path(t) / "yok.db", h), FileNotFoundError)))
        for ad, f in testler:
            ok = bool(f()); gecen += ok
            if not ok:
                print("BAŞARISIZ:", ad)
    print(f"veri_hazirla self-test: {gecen}/{len(testler)} geçti")
    return 0 if gecen == len(testler) else 1


def _hata_verir(f, tur) -> bool:
    try:
        f()
    except tur:
        return True
    return False


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--kaynak", type=Path, default=VARSAYILAN_KAYNAK)
    ap.add_argument("--hedef", type=Path, default=VARSAYILAN_HEDEF)
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test:
        sys.exit(self_test())
    r = hazirla(a.kaynak, a.hedef)
    print(f"hedef: {a.hedef} ({r['boyut_kb']} KB), alembic {r['alembic']}")
    for t in r["silinen_tablolar"]:
        print(f"  boşaltıldı  {t:28s} {r['once'][t]:>5} → 0")
    for t in ("tesvikler", "tesvik_cagrilari", "kurum_iletisim"):
        if t in r["sonra"]:
            print(f"  korundu     {t:28s} {r['sonra'][t]:>5}")
