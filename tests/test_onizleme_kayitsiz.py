"""POST /api/onizleme: kayıtsız eşleşme önizlemesi (app/onizleme.py)."""
from datetime import date, timedelta
from types import SimpleNamespace

from app.models import Tesvik, TesvikCagrisi, User, FinancialProfile
from app.onizleme import durum_belirle, kisa_neden, sirala


def _ekle(db, baslik, aktif=True, tutar=None, sektorler=("imalat",), cagri=False):
    t = Tesvik(kurum="KOSGEB", baslik=baslik, ozet="Özet metni.", detay="Ayrıntı.", aktif_mi=aktif,
               tesvil_tutari=tutar, uygunluk_kriterleri={"sektorler": list(sektorler)})
    db.add(t)
    db.flush()
    if cagri:
        bugun = date.today()
        db.add(TesvikCagrisi(tesvik_id=t.id, ad="çağrı", acilis=bugun - timedelta(days=1),
                             kapanis=bugun + timedelta(days=20), kaynak_url="https://ornek.gov.tr",
                             dogrulama_tarihi=bugun))
    db.commit()
    return t


GIRDI = {"sektor": "imalat", "bolge": "Ankara", "sirket_turu": "limited", "hedefler": ["yatirim"]}


def test_kayitsiz_calisir_en_cok_uc_kayit_ve_toplam(client, db_session):
    for i in range(5):
        _ekle(db_session, f"Program {i}")
    y = client.post("/api/onizleme", json=GIRDI)
    assert y.status_code == 200
    d = y.json()
    assert d["toplam"] == 5 and len(d["kayitlar"]) == 3
    assert d["kayitlar"][0]["neden"]


def test_hicbir_sey_kaydedilmez(client, db_session):
    _ekle(db_session, "Program")
    client.post("/api/onizleme", json=GIRDI)
    assert db_session.query(User).count() == 0
    assert db_session.query(FinancialProfile).count() == 0


def test_kapali_program_gelmez(client, db_session):
    _ekle(db_session, "Kapalı", aktif=False)
    _ekle(db_session, "Açık")
    basliklar = [k["baslik"] for k in client.post("/api/onizleme", json=GIRDI).json()["kayitlar"]]
    assert basliklar == ["Açık"]


def test_esit_skorda_acik_cagrili_one_cikar(client, db_session):
    _ekle(db_session, "Teyitsiz", aktif=None)
    _ekle(db_session, "Teyitli")
    _ekle(db_session, "Çağrısı açık", cagri=True)
    d = client.post("/api/onizleme", json=GIRDI).json()
    assert [k["baslik"] for k in d["kayitlar"]] == ["Çağrısı açık", "Teyitli", "Teyitsiz"]
    assert [k["durum"] for k in d["kayitlar"]] == ["acik_cagri", "teyit_edildi", "teyit_edilmedi"]


def test_skor_durumdan_once_gelir():
    def s(skor, aktif, ad):
        t = SimpleNamespace(aktif_mi=aktif, cagrilar=[], uygunluk_kriterleri={"sektorler": ["imalat"]},
                            tesvil_tutari=None, baslik=ad)
        return SimpleNamespace(tesvik=t, skor=skor, gerekce=[], eksik_kriterler=[])

    sonuc = sirala([s(0.6, True, "düşük"), s(0.9, None, "yüksek")], "imalat")
    assert [x.tesvik.baslik for x, _ in sonuc] == ["yüksek", "düşük"]


def test_sartli_program_yuksek_skorla_bile_one_cikmaz():
    def s(skor, ad, gerekce):
        t = SimpleNamespace(aktif_mi=True, cagrilar=[], uygunluk_kriterleri={"sektorler": ["imalat"]},
                            tesvil_tutari=None, baslik=ad)
        return SimpleNamespace(tesvik=t, skor=skor, gerekce=gerekce, eksik_kriterler=[])

    sonuc = sirala([s(0.9, "hamle", ["9903 ön değerlendirmesi: ŞARTLI — asgari yatırım aranır."]), s(0.6, "sade", [])], "imalat")
    assert [x.tesvik.baslik for x, _ in sonuc] == ["sade", "hamle"]


def test_kisa_neden():
    uzun = "9903 ön değerlendirmesi: ŞARTLI — " + "x" * 200
    assert kisa_neden(["Sektör uygun.", uzun]) == ["Sektör uygun.", "Ek şartları var; başvurmadan önce kontrol edin."]
    assert kisa_neden(["a", "b", "c", "d"]) == ["a", "b", "c"]


def test_durum_belirle():
    t = SimpleNamespace(aktif_mi=None)
    assert durum_belirle(t, [{"durum": "acik"}]) == "acik_cagri"
    assert durum_belirle(t, [{"durum": "yaklasiyor"}]) == "yaklasan_cagri"
    assert durum_belirle(t, []) == "teyit_edilmedi"


def test_gecersiz_girdi_422(client):
    assert client.post("/api/onizleme", json={"sektor": "uzay"}).status_code == 422
    assert client.post("/api/onizleme", json={"sektor": "imalat", "sirket_turu": "x"}).status_code == 422
    assert client.post("/api/onizleme", json={"sektor": "imalat", "hedefler": ["a"] * 50}).status_code == 422


def test_hiz_siniri(client):
    kodlar = [client.post("/api/onizleme", json=GIRDI).status_code for _ in range(22)]
    assert kodlar[0] == 200 and kodlar[-1] == 429


def test_girisli_liste_onizlemeyle_ayni_sirada(client, db_session):
    """/api/eslesme (Programlar sekmesi) tanışmadaki sıralamayı kullanır; kapalı program sona kalır."""
    _ekle(db_session, "Teyitsiz", aktif=None)
    _ekle(db_session, "Teyitli")
    _ekle(db_session, "Çağrısı açık", cagri=True)
    hesap = {"email": "sira@example.com", "password": "GucluSifre123", "full_name": "S", "company_name": "S Ltd"}
    h = {"Authorization": f"Bearer {client.post('/api/auth/signup', json=hesap).json()['access_token']}"}
    assert client.put("/api/profil", json={"sektor": "imalat", "bolge": "Ankara", "sirket_turu": "limited",
                                           "hedefler": ["yatirim"]}, headers=h).status_code == 200
    from app.models import Organization, PlanType
    org = db_session.query(Organization).first()
    org.plan = PlanType.PRO
    db_session.commit()
    girisli = [k["baslik"] for k in client.get("/api/eslesme", headers=h).json()["eslesen_tesvikler"]]
    onizleme = [k["baslik"] for k in client.post("/api/onizleme", json=GIRDI).json()["kayitlar"]]
    assert girisli == onizleme == ["Çağrısı açık", "Teyitli", "Teyitsiz"]
    _ekle(db_session, "Kapalı", aktif=False)
    tumu = [k["baslik"] for k in client.get("/api/eslesme?kapali_dahil=true", headers=h).json()["eslesen_tesvikler"]]
    assert tumu[-1] == "Kapalı"

def test_calisan_ve_ciro_araligi_olcegi_belirler(client, db_session):
    """Tanışmadaki çalışan/ciro aralığı (temsilî değer) KOBİ ölçeğine yansır: KOSGEB programı büyük işletmeye gelmez."""
    _ekle(db_session, "KOBİ programı")
    kobi = client.post("/api/onizleme", json=GIRDI | {"calisan_sayisi": 5, "yillik_ciro": 5_000_000}).json()
    buyuk = client.post("/api/onizleme", json=GIRDI | {"calisan_sayisi": 250, "yillik_ciro": 1_500_000_000}).json()
    assert kobi["toplam"] == 1 and buyuk["toplam"] == 0
    assert client.post("/api/onizleme", json=GIRDI | {"calisan_sayisi": -1}).status_code == 422
    assert db_session.query(FinancialProfile).count() == 0
