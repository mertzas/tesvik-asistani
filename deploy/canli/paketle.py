"""Packs what the server needs into one tar.gz: kod/ (source, .dockerignore rules), canli/ (this directory)
and canli/veri/tesvikler.db (from veri_hazirla.py). Uploads nothing by itself.

    python deploy/canli/paketle.py            # -> deploy/canli/paket/tesvik_canli.tar.gz
    python deploy/canli/paketle.py --self-test
"""
from __future__ import annotations

import argparse
import re
import sys
import tarfile
import tempfile
from pathlib import Path

sys.stdout.reconfigure(encoding="utf-8")

KOK = Path(__file__).resolve().parents[2]
CANLI = Path(__file__).resolve().parent
PAKET = CANLI / "paket"


def _desen_re(desen: str) -> re.Pattern:
    """Docker .dockerignore semantics: patterns are anchored at the context root; '**/' matches any
    number of directories; '*' never crosses '/'. A pattern that matches a directory excludes its contents."""
    d = desen.strip("/")
    r, i = "", 0
    while i < len(d):
        if d.startswith("**/", i):
            r += "(?:.*/)?"; i += 3
        elif d.startswith("**", i):
            r += ".*"; i += 2
        elif d[i] == "*":
            r += "[^/]*"; i += 1
        elif d[i] == "?":
            r += "[^/]"; i += 1
        else:
            r += re.escape(d[i]); i += 1
    return re.compile(r + "(?:/.*)?$")


def dockerignore_kurallari(kok: Path) -> list[tuple[bool, re.Pattern]]:
    kurallar = []
    for satir in (kok / ".dockerignore").read_text(encoding="utf-8").splitlines():
        s = satir.strip()
        if s and not s.startswith("#"):
            kurallar.append((s.startswith("!"), _desen_re(s.lstrip("!"))))
    return kurallar


def haric_mi(goreli: str, kurallar: list[tuple[bool, re.Pattern]]) -> bool:
    # Last matching rule wins, as in Docker.
    sonuc = False
    for istisna, desen in kurallar:
        if desen.match(goreli):
            sonuc = not istisna
    return sonuc


def kod_dosyalari(kok: Path) -> list[Path]:
    kurallar = dockerignore_kurallari(kok)
    out = []
    for p in sorted(kok.rglob("*")):
        if p.is_file():
            g = p.relative_to(kok).as_posix()
            if not haric_mi(g, kurallar):
                out.append(p)
    return out


CANLI_DOSYALARI = ("docker-compose.yml", "docker-compose.rekortiv.yml", "kurulum.sh", "yedek.sh",
                   "env.canli.ornek", "README.md", "nginx/ilk.conf", "nginx/tam.conf.sablon", "nginx/zz-tesvik.conf")
# Copied into the build context under another name (deploy/ itself is .dockerignore'd).
KOD_EKLERI = {"Dockerfile.hafif": "Dockerfile.canli"}


def paketle(kok: Path, canli: Path, veri: Path, hedef: Path) -> dict:
    if not veri.is_file():
        raise FileNotFoundError(f"{veri} yok — önce veri_hazirla.py")
    hedef.parent.mkdir(parents=True, exist_ok=True)
    kod = kod_dosyalari(kok)
    with tarfile.open(hedef, "w:gz") as tar:
        for p in kod:
            tar.add(p, arcname="kod/" + p.relative_to(kok).as_posix(), recursive=False)
        for g in CANLI_DOSYALARI:
            tar.add(canli / g, arcname="canli/" + g, recursive=False)
        for kaynak, ad in KOD_EKLERI.items():
            tar.add(canli / kaynak, arcname="kod/" + ad, recursive=False)
        tar.add(veri, arcname="canli/veri/tesvikler.db", recursive=False)
    return {"kod": len(kod), "boyut_kb": round(hedef.stat().st_size / 1024)}


def self_test() -> int:
    testler, gecen = [], 0
    kurallar = dockerignore_kurallari(KOK)
    for ad, yol, beklenen in [
        (".env hariç", ".env", True), (".env.example dahil", ".env.example", False),
        ("venv hariç", "venv/Lib/site.py", True), ("data hariç", "data/tesvikler.db", True),
        ("pycache hariç", "app/__pycache__/main.cpython-314.pyc", True), ("app dahil", "app/main.py", False),
        ("app/data dahil", "app/data/cagri_kaynaklari.json", False), ("Dockerfile.prod dahil", "Dockerfile.prod", False),
        ("migrations dahil", "migrations/env.py", False), ("tests hariç", "tests/test_csp.py", True),
        (".db.bak kökte hariç", "y.db.bak", True), ("app/tests dahil (yalnız kök tests hariç)", "app/tests.py", False),
        ("derin pycache hariç", "app/scrapers/__pycache__/x.pyc", True), ("data ön eki olan dosya dahil", "database.py", False),
    ]:
        testler.append((ad, lambda y=yol, b=beklenen: haric_mi(y, kurallar) == b))
    with tempfile.TemporaryDirectory() as t:
        veri = Path(t) / "v.db"; veri.write_bytes(b"SQLite format 3\x00")
        hedef = Path(t) / "p.tar.gz"
        r = paketle(KOK, CANLI, veri, hedef)
        with tarfile.open(hedef) as tar:
            adlar = set(tar.getnames())
        testler += [
            ("pakette Dockerfile.prod", lambda: "kod/Dockerfile.prod" in adlar),
            ("pakette app/main.py", lambda: "kod/app/main.py" in adlar),
            ("pakette kurulum.sh", lambda: "canli/kurulum.sh" in adlar),
            ("pakette Dockerfile.canli", lambda: "kod/Dockerfile.canli" in adlar),
            ("pakette rekortiv compose + nginx", lambda: {"canli/docker-compose.rekortiv.yml", "canli/nginx/zz-tesvik.conf"} <= adlar),
            ("pakette veri", lambda: "canli/veri/tesvikler.db" in adlar),
            ("pakette .env YOK", lambda: not any(a.endswith("/.env") for a in adlar)),
            ("pakette venv YOK", lambda: not any(a.startswith("kod/venv/") for a in adlar)),
            ("pakette geliştirme DB'si YOK", lambda: "kod/data/tesvikler.db" not in adlar),
            ("kod dosya sayısı makul", lambda: 50 < r["kod"] < 2000),
        ]
    for ad, f in testler:
        ok = bool(f()); gecen += ok
        if not ok:
            print("BAŞARISIZ:", ad)
    print(f"paketle self-test: {gecen}/{len(testler)} geçti")
    return 0 if gecen == len(testler) else 1


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args()
    if a.self_test:
        sys.exit(self_test())
    r = paketle(KOK, CANLI, PAKET / "tesvikler.db", PAKET / "tesvik_canli.tar.gz")
    print(f"{PAKET / 'tesvik_canli.tar.gz'}: {r['kod']} kod dosyası, {r['boyut_kb']} KB")
