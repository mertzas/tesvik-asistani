"""Web tanışma akışı ve ortak tema (2026-12-12): giriş sayfası altı çoktan seçmeli soruyla başlar; çalışan ve ciro
aralıklarının sunucuya giden temsilî değerleri KOBİ sınıf sınırlarıyla (app/kobi.py) aynı sınıfa düşmelidir, yoksa
"10–49 kişi" seçen kullanıcı başka ölçeğin programlarını görür. Panel ile giriş sayfası aynı tema dosyasını kullanır."""
import re
from pathlib import Path

from app.kobi import kobi_sinifi

STATIC = Path(__file__).resolve().parent.parent / "app" / "static"
GIRIS_JS = (STATIC / "js" / "giris.js").read_text(encoding="utf-8")
PANEL_JS = (STATIC / "js" / "panel.js").read_text(encoding="utf-8")
ESKI_MOR = ("#667eea", "#764ba2", "#4b55c4")


def _aralik(ad: str) -> dict:
    """giris.js içindeki `const AD = [[anahtar, etiket, alt, temsili], ...]` dizisini {anahtar: temsili} olarak okur."""
    blok = re.search(rf"const {ad} = \[(.*?)\n\];", GIRIS_JS, re.S).group(1)
    return {a: (None if t == "null" else int(t)) for a, t in re.findall(r'\["([^"]*)",\s*"[^"]*",\s*"[^"]*",\s*(null|\d+)\]', blok)}


def test_alti_soru_ve_cok_secenek():
    sorular = re.search(r"const SORULAR = \[(.*?)\n\];", GIRIS_JS, re.S).group(1)
    assert re.findall(r'alan: "(\w+)"', sorular) == ["sektor", "bolge", "sirket_turu", "calisan", "ciro", "hedefler"]
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    assert 'aria-valuemax="6"' in html and "Altı kısa soru" in html
    # kayıt ve giriş formları yerinde (kimlikler giris.js ve e2e araçlarınca kullanılıyor)
    for kimlik in ("login-email", "login-password", "signup-name", "signup-email", "signup-company", "signup-password-confirm"):
        assert f'id="{kimlik}"' in html, kimlik
    assert 'href="/sifre-sifirla"' in html and 'href="/kvkk"' in html


def test_calisan_araliklari_kobi_sinifina_duser():
    c = _aralik("CALISANLAR")
    assert list(c) == ["0", "1-9", "10-49", "50-249", "250+", ""] and c[""] is None
    beklenen = {"0": "mikro", "1-9": "mikro", "10-49": "kucuk", "50-249": "orta", "250+": "buyuk"}
    for anahtar, sinif in beklenen.items():   # ciro en küçük sınıfın limitinde: sınıfı çalışan sayısı belirler
        assert kobi_sinifi(c[anahtar], 1.0).sinif == sinif, anahtar


def test_ciro_araliklari_kobi_sinifina_duser():
    r = _aralik("CIROLAR")
    assert list(r) == ["0", "<1m", "1-10m", "10-100m", "100m-1b", "1b+", ""] and r[""] is None
    beklenen = {"0": "mikro", "<1m": "mikro", "1-10m": "mikro", "10-100m": "kucuk", "100m-1b": "orta", "1b+": "buyuk"}
    for anahtar, sinif in beklenen.items():   # tek çalışan: sınıfı ciro belirler
        assert kobi_sinifi(1, float(r[anahtar])).sinif == sinif, anahtar
    assert 0 < r["<1m"] <= 1_000_000 < r["1-10m"] <= 10_000_000 < r["10-100m"]


def test_onizleme_istegi_aralik_alanlarini_gonderir(client):
    assert "calisan_sayisi: temsili(CALISANLAR, c.calisan)" in GIRIS_JS and "yillik_ciro: temsili(CIROLAR, c.ciro)" in GIRIS_JS
    # giris.js'in gönderdiği gövde biçimi uç noktada kabul ediliyor
    r = client.post("/api/onizleme", json={"sektor": "imalat", "bolge": "Konya", "sirket_turu": "limited",
                                           "calisan_sayisi": 25, "yillik_ciro": 50_000_000, "hedefler": ["makine"]})
    assert r.status_code == 200 and set(r.json()) >= {"toplam", "kayitlar"}


def test_panel_ve_giris_ortak_temayi_kullanir(client):
    for sayfa, govde in (("index.html", '<body class="giris-sayfa">'), ("dashboard.html", '<body class="panel">')):
        html = (STATIC / sayfa).read_text(encoding="utf-8")
        assert '<link rel="stylesheet" href="/static/css/tema.css">' in html and govde in html, sayfa
        assert not any(renk in html.lower() for renk in ESKI_MOR) and "gradient" not in html, sayfa
    # tema, panelin satır içi <style> bloğundan SONRA yüklenir (aynı özgüllükte sonradan gelen kazanır)
    panel = (STATIC / "dashboard.html").read_text(encoding="utf-8")
    assert panel.index("</style>") < panel.index("/static/css/tema.css")
    assert not any(renk in PANEL_JS.lower() for renk in ESKI_MOR)
    r = client.get("/static/css/tema.css")
    assert r.status_code == 200 and "--ana: #0F5C4A" in r.text and r.headers.get("cache-control") == "no-cache"
    # CSP: dış yazı tipi / dış stil yok
    assert "fonts.googleapis" not in r.text and "@import" not in r.text


def test_baslangic_rehberi_panelde_tanimli():
    assert "function rehberHtml(d)" in PANEL_JS and "return rehberHtml(d) + adim" in PANEL_JS
    assert "rehberGizle: () => rehberGizle()," in PANEL_JS
    # yan menü bağlantısının içindeki ikon tıklanınca da bölüm açılır (e.target değil, bağlantının kendisi)
    assert "link.dataset.section" in PANEL_JS and "e.target.dataset.section" not in PANEL_JS
