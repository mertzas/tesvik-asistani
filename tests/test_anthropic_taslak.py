"""Anthropic yalnız başvuru taslağı için (2026-10-27). Ağ çağrısı YOK: Anthropic istemcisi sahte.

Kural: LLM_SAGLAYICI=anthropic yapılandırılsa bile danışman yanıtı ve NACE çıkarımı ona gitmez (kapsam yalnız
taslak); taslak yalnız kuruluş Ayarlar'dan açınca ("kabul:anthropic") üretilir; kendi sunucumuz için verilen kabul
Anthropic'i açmaz; model reddederse ya da yanıt kesilirse taslak saklanmaz.
"""
import uuid
from types import SimpleNamespace

import pytest

import app.main as anamodul
from app import llm_saglayici
from app.models import BasvuruTakibi, Organization, PlanType, Tesvik


@pytest.fixture
def anthropic_env(monkeypatch):
    monkeypatch.setenv("LLM_SAGLAYICI", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    monkeypatch.delenv("LLM_MODEL", raising=False)


@pytest.fixture
def sahte_anthropic(monkeypatch):
    sahte = llm_saglayici._SahteAnthropic("## A.3 Proje Kısa Tanıtımı\nMetin [DOLDURUN: hedef]")
    monkeypatch.setattr(llm_saglayici, "_anthropic_istemci", lambda s: sahte)
    return sahte


def _hesap(client, db_session, plan=PlanType.PRO):
    r = client.post("/api/auth/signup", json={"email": f"an{uuid.uuid4().hex[:8]}@example.com",
                                              "password": "Parola123", "full_name": "A", "company_name": "B"})
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    org = db_session.query(Organization).order_by(Organization.created_at.desc()).first()
    org.plan = plan
    db_session.commit()
    return h, org


def test_saglayici_kapsami_ve_durum_ucu(client, db_session, anthropic_env):
    h, _ = _hesap(client, db_session)
    j = client.get("/api/yapay-zeka", headers=h).json()
    assert j["saglayici"] == "anthropic" and j["etkin"] and j["ucuncu_taraf"] and j["yurtdisi"]
    assert j["kapsam"] == ["taslak"] and j["riza_gerekli"] and j["riza_gecerli"] is False
    assert j["dis_model_kullaniliyor"] is False, "danışman Anthropic'i kullanmaz"
    assert j["model"] == "claude-opus-5-5"


def test_danisman_anthropic_acikken_bile_yerelde_kalir(client, db_session, anthropic_env, monkeypatch):
    kayitlar = []

    def _sahte(soru, profil=None, llm_kullan=True, **_kw):
        kayitlar.append({"profil": profil, "llm_kullan": llm_kullan})
        return "[test] yanıt"
    monkeypatch.setattr(anamodul, "answer", _sahte)
    h, org = _hesap(client, db_session)
    r = client.post("/api/organizations/ai-riza", json={"riza": True}, headers=h)
    assert r.status_code == 200 and "Anthropic, PBC (ABD)" in r.json()["mesaj"] and "danışman" in r.json()["mesaj"]
    db_session.refresh(org)
    assert org.ai_riza_saglayici == "kabul:anthropic"
    client.post("/api/sor", json={"question": "KOSGEB desteği var mı"}, headers=h)
    assert kayitlar[-1]["llm_kullan"] is False and kayitlar[-1]["profil"] is None
    assert client.get("/api/yapay-zeka", headers=h).json()["dis_model_kullaniliyor"] is False


def test_taslak_anthropic_ile_resmi_form_bolumleri_ve_cevaplarla(client, db_session, anthropic_env, sahte_anthropic):
    db_session.add(Tesvik(id=34, kurum="TUBITAK", baslik="1501 - TÜBİTAK Sanayi Ar-Ge Projeleri Destekleme Programı",
                          ozet="Sanayi Ar-Ge projeleri", detay="d", aktif_mi=True, kaynak_url="https://t/34",
                          uygunluk_kriterleri={"sektorler": ["arge"]}, tesvil_tutari="%75'e kadar hibe",
                          basvuru_sartlari=["Sermaye şirketi olmak"], gerekli_belgeler=["AGY100"], basvuru_yeri="PRODİS"))
    db_session.commit()
    h, org = _hesap(client, db_session)
    client.put("/api/profil", json={"sektor": "arge", "bolge": "Ankara", "calisan_sayisi": 12, "yillik_ciro": 14_500_000,
                                    "nace_kodu": "62.01", "sirket_turu": "limited"}, headers=h)
    # Rıza yokken 403, veri gitmez
    r = client.post("/api/basvuru-listesi/34/taslak?yontem=yapay_zeka", json={}, headers=h)
    assert r.status_code == 403 and not sahte_anthropic.cagrilar
    client.post("/api/organizations/ai-riza", json={"riza": True}, headers=h)
    govde = {"cevaplar": {"proje_adi": "Akıllı sensör hattı", "proje_ozeti": "Üretim hattına sensör.",
                          "butce": [{"kalem": "Sensör seti", "tutar": 320000}, {"kalem": "Yazılım", "tutar": 180000}],
                          "destek_orani": 75}}
    r = client.post("/api/basvuru-listesi/34/taslak?yontem=yapay_zeka", json=govde, headers=h)
    assert r.status_code == 200, r.text
    assert len(sahte_anthropic.cagrilar) == 1
    istek = sahte_anthropic.cagrilar[0]
    assert istek["model"] == "claude-opus-5-5" and istek["fallbacks"] == "default"
    assert "## A.3 Proje Kısa Tanıtımı" in istek["system"] and "## D.2 Ulusal Kazanımlar" in istek["system"]
    assert "Hiçbir hesap yapma" in istek["system"]
    kullanici = istek["messages"][0]["content"]
    assert "FORM BÖLÜMLERİ" in kullanici and "Akıllı sensör hattı" in kullanici
    # Para alanları dayanak denetiminin tanıdığı biçimde; toplam ve destek (kayıttaki %75) kodda hesaplanmış
    assert "- bütçe kalemi: Sensör seti — 320.000 TL" in kullanici and "yıllık ciro: 14.500.000 TL" in kullanici
    assert "bütçe toplamı (hesaplandı): 500.000 TL" in kullanici
    assert "talep edilebilecek destek (hesaplandı, 500.000 TL × %75): 375.000 TL" in kullanici
    assert "çalışan sayısı: 12" in kullanici
    for gizli in ("Parola123", "@example.com", "sk-ant-test"):
        assert gizli not in kullanici and gizli not in istek["system"]
    kayit = db_session.query(BasvuruTakibi).filter(BasvuruTakibi.org_id == org.id).first()
    assert kayit.taslak.startswith("> **Ön taslak") and "## A.3" in kayit.taslak
    assert kayit.taslak_model == "anthropic:claude-opus-5-5"


def test_ozel_sunucu_kabulu_anthropici_acmaz(client, db_session, anthropic_env, sahte_anthropic):
    db_session.add(Tesvik(id=9, kurum="KOSGEB", baslik="Küresel Rekabetçilik", ozet="o", detay="d", aktif_mi=True,
                          kaynak_url="https://t/9", uygunluk_kriterleri={"sektorler": ["genel"]}))
    db_session.commit()
    h, org = _hesap(client, db_session)
    client.put("/api/profil", json={"sektor": "imalat", "bolge": "Konya", "calisan_sayisi": 30,
                                    "yillik_ciro": 50_000_000}, headers=h)
    org.ai_riza_saglayici = llm_saglayici.KULLANIM_KAYDI   # "kabul:ozel_sunucu"
    db_session.commit()
    r = client.post("/api/basvuru-listesi/9/taslak?yontem=yapay_zeka", json={}, headers=h)
    assert r.status_code == 403 and not sahte_anthropic.cagrilar


@pytest.mark.parametrize("durma", ["refusal", "max_tokens"])
def test_red_ve_kesik_yanit_saklanmaz_hak_dusmez(client, db_session, anthropic_env, monkeypatch, durma):
    sahte = llm_saglayici._SahteAnthropic("## 1. İşletme tanıtımı\nx", durma=durma)
    monkeypatch.setattr(llm_saglayici, "_anthropic_istemci", lambda s: sahte)
    db_session.add(Tesvik(id=9, kurum="KOSGEB", baslik="Küresel Rekabetçilik", ozet="o", detay="d", aktif_mi=True,
                          kaynak_url="https://t/9", uygunluk_kriterleri={"sektorler": ["genel"]}))
    db_session.commit()
    h, org = _hesap(client, db_session)
    client.put("/api/profil", json={"sektor": "imalat", "bolge": "Konya", "calisan_sayisi": 30,
                                    "yillik_ciro": 50_000_000}, headers=h)
    client.post("/api/organizations/ai-riza", json={"riza": True}, headers=h)
    r = client.post("/api/basvuru-listesi/9/taslak?yontem=yapay_zeka", json={}, headers=h)
    assert r.status_code == 503 and len(sahte.cagrilar) == 1
    kayit = db_session.query(BasvuruTakibi).filter(BasvuruTakibi.org_id == org.id).first()
    assert kayit is None or not kayit.taslak


def test_nace_cikarimi_anthropic_ile_calismaz(anthropic_env):
    import asyncio
    from app import nace_extraction
    with pytest.raises(nace_extraction.ExtractionError):
        asyncio.run(nace_extraction.extract_nace_scope({"id": 1, "baslik": "Program", "aciklama": "x" * 50}))


def test_kapatma_mesaji_ve_kaydin_silinmesi(client, db_session, anthropic_env):
    h, org = _hesap(client, db_session)
    client.post("/api/organizations/ai-riza", json={"riza": True}, headers=h)
    r = client.post("/api/organizations/ai-riza", json={"riza": False}, headers=h)
    assert r.status_code == 200 and "şablon" in r.json()["mesaj"]
    db_session.refresh(org)
    assert org.ai_riza_saglayici is None


def test_tamamla_metin_bloklarini_birlestirir_usage_okur(anthropic_env):
    s = llm_saglayici.saglayici()
    sahte = llm_saglayici._SahteAnthropic("## 1. İşletme tanıtımı\nmetin")
    metin, bilgi = llm_saglayici.tamamla("S", "K", max_tokens=100, s=s, istemci=sahte)
    assert metin.startswith("## 1.") and bilgi["giris"] == 1500 and bilgi["cikis"] == 400
    assert sahte.cagrilar[0]["max_tokens"] == 100 and "thinking" not in sahte.cagrilar[0]


def test_api_hatasi_llm_hatasi_olur_govde_sizmaz(anthropic_env):
    class _Bozuk:
        beta = SimpleNamespace(messages=SimpleNamespace(stream=lambda **k: (_ for _ in ()).throw(
            RuntimeError("GİZLİ İSTEK GÖVDESİ"))))
    with pytest.raises(llm_saglayici.LLMHatasi) as e:
        llm_saglayici.tamamla("S", "K", s=llm_saglayici.saglayici(), istemci=_Bozuk())
    assert "GİZLİ" not in str(e.value)


def test_kvkk_metni_anthropic_taslagini_anlatir():
    from pathlib import Path
    metin = (Path(__file__).resolve().parent.parent / "app/static/kvkk.html").read_text(encoding="utf-8")
    assert 'id="yapay-zeka-taslak"' in metin and "Anthropic, PBC" in metin and "api.anthropic.com" in metin
    assert "danışmana sorduğunuz sorular gönderilmez" in metin


def test_self_test_bayragi():
    import subprocess
    import sys
    from pathlib import Path
    r = subprocess.run([sys.executable, "-m", "app.llm_saglayici", "--self-test"],
                       cwd=Path(__file__).resolve().parent.parent, stdin=subprocess.DEVNULL, capture_output=True,
                       text=True, encoding="utf-8")
    assert r.returncode == 0, r.stdout + r.stderr
