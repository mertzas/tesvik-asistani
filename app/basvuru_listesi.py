"""Başvuru kontrol listesi (2026-10-08): bulunan teşvik için şart, belge ve başvuru adımlarını işaretlenebilir liste
olarak sunar ve kullanıcının işaretlerini saklar. Evrak hazırlama desteğinin ilk adımı.

Maddeler (uydurma madde yok) beş türdür ve her türün etkileşimi ayrıdır (2026-10-10, kontrol listesi denetimi):
  sart   "Başvurabilir miyim?"   -> Evet / Hayır / Emin değilim (uygunluk_cevaplari)
  belge  "Hazırlanacak belgeler" -> hazır işareti (isaretli)
  adim   "Başvuru adımları"      -> yapıldı işareti (isaretli)
  kural, bilgi "Bilmeniz gerekenler" -> işaretlenmez, ilerlemeye sayılmaz
Kaynak: Tesvik.kontrol_listesi (denetlenmiş; her maddede resmî sayfadan alıntı ve doğrulama durumu,
scripts/fix_veri_2026_10_10_kontrol_listesi_tur19.py). Boşsa eski yol: basvuru_sartlari (kural kalıbı -> kural),
gerekli_belgeler, basvuru_yeri (+ basvuru_suresi).
Madde anahtarı metnin özetidir: metin değişirse eski işaret düşer (yanlış madde işaretli görünmez).

Yazdırma/PDF tarayıcıda (window.print) yapılır; sunucuda PDF üretilmez.

    python -m app.basvuru_listesi --self-test
"""
from __future__ import annotations

import hashlib
import re
import sys
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from typing import Literal

from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app import basvuru_taslagi, llm_saglayici
from app.sablon_taslak import KURAL
from app.cagrilar import program_cagrilari
from app.auth import get_current_org
from app.models import BasvuruTakibi, FinancialProfile, IkasBaglanti, Organization, PlanType, Tesvik, get_db
from app.rate_limit import org_hiz_siniri, sayac as hiz_sayaci

router = APIRouter(prefix="/api/basvuru-listesi", tags=["başvuru kontrol listesi"])

TUR_ETIKETI = {"sart": "Şart", "belge": "Belge", "adim": "Adım", "kural": "Kural", "bilgi": "Bilgi"}
ONEK = {"sart": "s", "belge": "b", "adim": "a", "kural": "k", "bilgi": "i"}
ISARETLENIR = {"belge", "adim"}
CEVAPLAR = ("evet", "hayir", "bilmiyorum")
EN_COK_MADDE = 100
# Koşullu cümle ("Fındık üreticisiyseniz: …", "E-İhracat Konsorsiyumu bünyesindeyseniz, …") herkese sorulan bir şart
# değil, yalnız o durumdakine uygulanan kuraldır. Şart sayılınca koşulun dışındaki kullanıcı dürüstçe "Hayır" deyip
# programı kendine kapatıyordu (arayüz simülasyonu 2026-10-12: çilek üreticisinin Meyve-Sebze Temel Destek listesinde
# fındık ilçe şartı). Anahtar "sart" türünden üretilmeye devam eder; kayıtlı işaretler kaybolmaz.
KOSULLU_SART = re.compile(r"^[^:;.]{0,80}?\w(?:y?sen|y?san)(?:iz|ız)\s*[:,]", re.IGNORECASE)
GUNLUK_TASLAK_SINIRI = 5  # kuruluş başına; her taslak bir ücretli dış model çağrısı


def _anahtar(tur: str, metin: str) -> str:
    ozet = hashlib.sha1(" ".join(metin.split()).lower().encode("utf-8")).hexdigest()[:10]
    # Eski türlerde ilk harf (sart s:, belge b:, basvuru b:) kullanılıyordu; kayıtlı işaretler bu anahtarlarla eşleşir.
    return f"{ONEK.get(tur, tur[0])}:{ozet}"


def _liste(deger) -> list[str]:
    if not deger:
        return []
    if isinstance(deger, str):  # eski kayıtlarda tek metin olabilir
        return [deger]
    return [str(x).strip() for x in deger if str(x).strip()]


def maddeler(t: Tesvik) -> list[dict]:
    """Sıralı madde listesi (şartlar, belgeler, adımlar, kurallar, bilgiler). Aynı metin bir kez."""
    sonuc, gorulen = [], set()

    def ekle(tur: str, metin: str, alinti: str | None = None, kaynak_url: str | None = None,
             dogrulandi: bool | None = None, eski_tur: str | None = None):
        metin = " ".join(str(metin).split())
        anahtar = _anahtar(eski_tur or tur, metin)
        if not metin or anahtar in gorulen:
            return
        gorulen.add(anahtar)
        sonuc.append({"anahtar": anahtar, "tur": tur, "metin": metin, "kural": tur in ("kural", "bilgi"),
                      "alinti": alinti, "kaynak_url": kaynak_url, "dogrulandi": dogrulandi})

    if t.kontrol_listesi:
        for x in t.kontrol_listesi:
            if x.get("tur") in TUR_ETIKETI:
                kosullu = x["tur"] == "sart" and KOSULLU_SART.match(" ".join((x.get("metin") or "").split()))
                ekle("kural" if kosullu else x["tur"], x.get("metin") or "", x.get("alinti"), x.get("kaynak_url"),
                     bool(x.get("dogrulandi")), eski_tur="sart" if kosullu else None)
        return sonuc[:EN_COK_MADDE]
    for s in _liste(t.basvuru_sartlari):
        # Kural ("…desteklenmez", "en fazla 2 proje"): yapılacak iş değil; işaretlenmez, ilerlemeye sayılmaz.
        ekle("kural" if KURAL.search(s) or KOSULLU_SART.match(s) else "sart", s, eski_tur="sart")
    for b in _liste(t.gerekli_belgeler):
        ekle("belge", b)
    if (t.basvuru_yeri or "").strip():
        metin = f"Başvuruyu yap: {t.basvuru_yeri.strip()}"
        if (t.basvuru_suresi or "").strip():
            metin += f" — {t.basvuru_suresi.strip()}"
        ekle("adim", metin, eski_tur="basvuru")
    sonuc.sort(key=lambda m: list(TUR_ETIKETI).index(m["tur"]))
    return sonuc[:EN_COK_MADDE]


def _yanit(t: Tesvik, kayit: BasvuruTakibi | None) -> dict:
    from app.sablon_taslak import bolum6_guncelle, taslak_kapsami
    liste = maddeler(t)
    isaretli = set(kayit.isaretli or []) if kayit else set()
    cevaplar = (kayit.uygunluk_cevaplari or {}) if kayit else {}
    for m in liste:
        m["isaretli"] = m["tur"] in ISARETLENIR and m["anahtar"] in isaretli
        # Eski sürümde şart da onay kutusuydu: işaretliyse "evet" sayılır, açık cevap önce gelir.
        m["cevap"] = ((cevaplar.get(m["anahtar"]) or ("evet" if m["anahtar"] in isaretli else None))
                      if m["tur"] == "sart" else None)
    isler = [m for m in liste if m["tur"] in ISARETLENIR]
    sartlar = [m for m in liste if m["tur"] == "sart"]
    return {
        "tesvik": {"id": t.id, "baslik": t.baslik, "kurum": t.kurum, "kaynak_url": t.kaynak_url,
                   "basvuru_yeri": t.basvuru_yeri, "basvuru_suresi": t.basvuru_suresi, "aktif_mi": t.aktif_mi,
                   "basvuru_bicimi": t.basvuru_bicimi},
        "maddeler": liste,
        "tamamlanan": sum(m["isaretli"] for m in isler),
        "toplam": len(isler),
        "uygunluk": {"toplam": len(sartlar), **{c: sum(m["cevap"] == c for m in sartlar) for c in CEVAPLAR}},
        "taslak_kapsami": taslak_kapsami(t),
        "takipte": kayit is not None,
        "guncelleme": kayit.guncelleme.isoformat() if kayit and kayit.guncelleme else None,
        # 6. bölüm (şartlar, belgeler, adımlar) her okumada güncel işaretlerle (panel ve Word çıktısı aynı durumu gösterir).
        "taslak": bolum6_guncelle(kayit.taslak, liste) if kayit else None,
        "taslak_tarihi": kayit.taslak_tarihi.isoformat() if kayit and kayit.taslak_tarihi else None,
        "taslak_cevaplar": kayit.taslak_cevaplar if kayit else None,
        # Dönemsel çağrılar (app/cagrilar.py): açık/yaklaşan önce; yoksa boş liste ("tarih duyurulmadı").
        "cagrilar": program_cagrilari(t),
        "uyari": None if liste else ("Bu destek için şart/belge bilgisi henüz sistemde yok; kurumun resmi "
                                     "sayfasından kontrol edin."),
    }


def profil_uyarisi(t: Tesvik, profil: FinancialProfile | None) -> str | None:
    """Takipteki program artık kapalıysa ya da profile göre başvurulamıyorsa kullanıcıya gösterilecek uyarı
    (2026-10-11: profil alanları eklendikten sonra elenen Organik Tarım "Başvurularım"da uyarısız kalıyordu)."""
    from app.matching import uygunluk_engeli
    from app.yerel_danisman import kullanici_durum_notu
    if t.aktif_mi is False:
        neden = kullanici_durum_notu(t.durum_notu)
        return "Bu program şu an başvuruya açık değil" + (f": {neden}." if neden else "; güncel durumu kurumdan teyit edin.")
    engel = uygunluk_engeli(t, profil) if profil is not None else None
    return f"Profilinize göre bu programa başvuramazsınız: {engel}. Profiliniz değiştiyse güncelleyin." if engel else None


def _profil(db: Session, org: Organization) -> FinancialProfile | None:
    return db.query(FinancialProfile).filter(FinancialProfile.org_id == org.id).first()


def _tesvik(db: Session, tesvik_id: int) -> Tesvik:
    t = db.get(Tesvik, tesvik_id)
    if t is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Teşvik bulunamadı")
    return t


def _kayit(db: Session, org: Organization, tesvik_id: int) -> BasvuruTakibi | None:
    return db.query(BasvuruTakibi).filter(BasvuruTakibi.org_id == org.id,
                                          BasvuruTakibi.tesvik_id == tesvik_id).first()


class IsaretGirdi(BaseModel):
    isaretli: list[str] = Field(default_factory=list, max_length=EN_COK_MADDE)
    # Verilmezse kayıtlı cevaplar korunur; verilirse tam liste (anahtar -> evet | hayir | bilmiyorum).
    uygunluk: dict[str, Literal["evet", "hayir", "bilmiyorum"]] | None = Field(None, max_length=EN_COK_MADDE)


AY = r"^\d{4}-(0[1-9]|1[0-2])$"


class Faaliyet(BaseModel):
    ad: str = Field("", max_length=200)
    baslangic: str | None = Field(None, pattern=AY)
    bitis: str | None = Field(None, pattern=AY)


class ButceKalemi(BaseModel):
    kalem: str = Field("", max_length=200)
    tutar: float = Field(0, ge=0, le=1e11)


class TaslakCevaplari(BaseModel):
    """Taslak sihirbazı cevapları (app/sablon_taslak.sorular yapısına göre)."""
    proje_adi: str = Field("", max_length=200)
    proje_ozeti: str = Field("", max_length=2000)
    gerekce: dict[str, str] = Field(default_factory=dict, max_length=20)
    faaliyetler: list[Faaliyet] = Field(default_factory=list, max_length=20)
    butce: list[ButceKalemi] = Field(default_factory=list, max_length=30)
    destek_orani: float | None = Field(None, gt=0, le=100)
    ciktilar: dict[str, str] = Field(default_factory=dict, max_length=20)


class TaslakGirdisi(BaseModel):
    cevaplar: TaslakCevaplari | None = None


@router.get("")
def takip_edilenler(current_org: Organization = Depends(get_current_org), db: Session = Depends(get_db)):
    """Kullanıcının kontrol listesi açtığı teşvikler, ilerlemeyle (en son güncellenen başta)."""
    kayitlar = (db.query(BasvuruTakibi).filter(BasvuruTakibi.org_id == current_org.id)
                .order_by(BasvuruTakibi.guncelleme.desc()).all())
    sonuc = []
    profil = _profil(db, current_org)
    for k in kayitlar:
        t = db.get(Tesvik, k.tesvik_id)
        if t is None:
            continue
        y = _yanit(t, k)
        sonuc.append({"tesvik_id": t.id, "baslik": t.baslik, "kurum": t.kurum, "aktif_mi": t.aktif_mi,
                      "tamamlanan": y["tamamlanan"], "toplam": y["toplam"], "guncelleme": y["guncelleme"],
                      "profil_uyarisi": profil_uyarisi(t, profil)})
    return {"listeler": sonuc}


@router.get("/{tesvik_id}")
def liste_getir(tesvik_id: int, current_org: Organization = Depends(get_current_org), db: Session = Depends(get_db)):
    t = _tesvik(db, tesvik_id)
    return {**_yanit(t, _kayit(db, current_org, tesvik_id)), "profil_uyarisi": profil_uyarisi(t, _profil(db, current_org))}


@router.get("/{tesvik_id}/docx", dependencies=[Depends(org_hiz_siniri(30))])
def liste_word(tesvik_id: int, current_org: Organization = Depends(get_current_org), db: Session = Depends(get_db)):
    """Kontrol listesi + başvuru dönemleri + ön taslak tek Word dosyası (app/basvuru_docx.py). Yeni veri üretmez."""
    from urllib.parse import quote

    from fastapi.responses import Response

    from app.basvuru_docx import belge_olustur, dosya_adi
    t = _tesvik(db, tesvik_id)
    ascii_ad, utf8_ad = dosya_adi(t.baslik)
    return Response(
        content=belge_olustur(_yanit(t, _kayit(db, current_org, tesvik_id))),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f"attachment; filename=\"{ascii_ad}\"; filename*=UTF-8''{quote(utf8_ad)}",
                 "Cache-Control": "no-store"})


@router.put("/{tesvik_id}", dependencies=[Depends(org_hiz_siniri(60))])
def isaretleri_kaydet(tesvik_id: int, girdi: IsaretGirdi, current_org: Organization = Depends(get_current_org),
                      db: Session = Depends(get_db)):
    """Belge/adım işaretlerini (tam liste) ve şart cevaplarını kaydeder. İlk kayıt takibi başlatır."""
    t = _tesvik(db, tesvik_id)
    liste = maddeler(t)
    isaretlenir = {m["anahtar"] for m in liste if m["tur"] in ISARETLENIR}
    sart = {m["anahtar"] for m in liste if m["tur"] == "sart"}
    bilinmeyen = sorted(set(girdi.isaretli) - isaretlenir) + sorted(set(girdi.uygunluk or {}) - sart)
    if bilinmeyen:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                            detail="Liste güncellenmiş olabilir; sayfayı yenileyip tekrar deneyin.")
    simdi = datetime.now(timezone.utc).replace(tzinfo=None)
    kayit = _kayit(db, current_org, tesvik_id)
    if kayit is None:
        kayit = BasvuruTakibi(org_id=current_org.id, tesvik_id=tesvik_id, olusturma=simdi)
        db.add(kayit)
    kayit.isaretli = sorted(set(girdi.isaretli))
    if girdi.uygunluk is not None:
        kayit.uygunluk_cevaplari = dict(sorted(girdi.uygunluk.items()))
    kayit.guncelleme = simdi
    db.commit()
    db.refresh(kayit)
    return _yanit(t, kayit)


@router.get("/{tesvik_id}/taslak-sorulari")
def taslak_sorulari(tesvik_id: int, current_org: Organization = Depends(get_current_org), db: Session = Depends(get_db)):
    """Sihirbaz: programın türüne göre sorular, önerilen adımlar, gider türleri, kayıttaki oran seçenekleri, üst limit
    ve kayıtlı cevaplar."""
    from app import sablon_taslak
    t = _tesvik(db, tesvik_id)
    kayit = _kayit(db, current_org, tesvik_id)
    return {**sablon_taslak.sorular(t), "cevaplar": kayit.taslak_cevaplar if kayit else None}


@router.post("/{tesvik_id}/taslak")
def taslak_olustur(tesvik_id: int, girdi: TaslakGirdisi | None = None,
                   yontem: str = Query("sablon", pattern="^(sablon|yapay_zeka)$"),
                   current_org: Organization = Depends(get_current_org), db: Session = Depends(get_db)):
    """Başvuru ön taslağı. yontem=sablon (varsayılan, 2026-10-08): yapay zekâsız, kayıtlı verilerden şablonla
    (app/sablon_taslak.py); plan ve servis gerektirmez. yontem=yapay_zeka: kendi sunucumuzdaki dil modeliyle
    (app/basvuru_taslagi.py, app/llm_saglayici.py); koşullar model çağrısından ÖNCE sırayla denetlenir: PRO+ plan,
    yapılandırılmış iç ağ modeli, kuruluşun modeli açmış olması, kayıtlı profil, günlük sınır. Hiçbir yolda veri
    üçüncü tarafa ya da yurt dışına gitmez."""
    if yontem == "sablon":
        return _sablon_taslak(tesvik_id, current_org, db, girdi.cevaplar if girdi else None)
    if current_org.plan == PlanType.FREE:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail="Başvuru taslağı PRO ve üzeri planlarda kullanılabilir.")
    saglayici = llm_saglayici.saglayici()
    if not llm_saglayici.etkin_mi(saglayici, "taslak"):
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail="Yapay zekâ servisi bu sunucuda yapılandırılmamış; şablon taslağını kullanın.")
    if not llm_saglayici.riza_gecerli_mi(current_org, saglayici):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail=f"{saglayici.ad} sizin için kapalı; Ayarlar bölümünden açabilir ya da şablon "
                                   "taslağını kullanabilirsiniz.")
    t = _tesvik(db, tesvik_id)
    profil_row = db.query(FinancialProfile).filter(FinancialProfile.org_id == current_org.id).first()
    if profil_row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Önce Profil & Öneriler bölümünden işletme profilinizi kaydedin.")
    izin, _ = hiz_sayaci.izin_ver(f"taslak:{current_org.id}", GUNLUK_TASLAK_SINIRI, 86400)
    if not izin:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                            detail=f"Günlük {GUNLUK_TASLAK_SINIRI} taslak sınırına ulaştınız; yarın tekrar deneyin.")

    from app.ikas_veri_esleme import baglam_alanlari
    from app.rag import profil_sozlugu
    kayit = _kayit(db, current_org, tesvik_id)
    profil = profil_sozlugu(profil_row)
    # Bağlı İKAS mağazası varsa sipariş toplamları (kişisel veri değil) taslağa girer: e-ihracat ve ciro
    # bölümleri [DOLDURUN] yerine mağazanın kendi verisiyle başlar (KVKK metninde belirtildi).
    ikas = db.query(IkasBaglanti).filter(IkasBaglanti.org_id == current_org.id,
                                         IkasBaglanti.baglanti_durumu == "bagli").first()
    profil.update(baglam_alanlari(ikas.son_ozet if ikas else None))
    # Sihirbaz cevapları (bu istekte verilen, yoksa kayıtlı) modele bağlam olarak gider: rakamlar kullanıcının kendi
    # beyanıdır, dayanak denetiminden geçer; model profilde olmayanı uydurmak yerine bunları kullanır.
    cevaplar = (girdi.cevaplar if girdi and girdi.cevaplar else None) or (kayit.taslak_cevaplar if kayit else None)
    try:
        metin, _kullanim = basvuru_taslagi.uret(t, profil, _yanit(t, kayit)["maddeler"], cevaplar=cevaplar)
    except basvuru_taslagi.TaslakHatasi as e:
        hiz_sayaci.iade(f"taslak:{current_org.id}")   # üretilemeyen taslak günlük hakkı düşürmez
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(e))
    except Exception:
        hiz_sayaci.iade(f"taslak:{current_org.id}")
        raise
    simdi = datetime.now(timezone.utc).replace(tzinfo=None)
    if kayit is None:
        kayit = BasvuruTakibi(org_id=current_org.id, tesvik_id=tesvik_id, isaretli=[], olusturma=simdi)
        db.add(kayit)
    kayit.taslak, kayit.taslak_tarihi, kayit.taslak_model = metin, simdi, f"{saglayici.kod}:{saglayici.model}"[:60]
    kayit.guncelleme = simdi
    db.commit()
    db.refresh(kayit)
    return _yanit(t, kayit)


def _profil_ve_ikas(db: Session, org: Organization) -> dict | None:
    from app.ikas_veri_esleme import baglam_alanlari
    from app.rag import profil_sozlugu
    profil_row = db.query(FinancialProfile).filter(FinancialProfile.org_id == org.id).first()
    if profil_row is None:
        return None
    profil = profil_sozlugu(profil_row)
    ikas = db.query(IkasBaglanti).filter(IkasBaglanti.org_id == org.id, IkasBaglanti.baglanti_durumu == "bagli").first()
    profil.update(baglam_alanlari(ikas.son_ozet if ikas else None))
    return profil


def _taslagi_kaydet(db: Session, org: Organization, t: Tesvik, kayit: BasvuruTakibi | None, metin: str,
                    model: str) -> dict:
    simdi = datetime.now(timezone.utc).replace(tzinfo=None)
    if kayit is None:
        kayit = BasvuruTakibi(org_id=org.id, tesvik_id=t.id, isaretli=[], olusturma=simdi)
        db.add(kayit)
    kayit.taslak, kayit.taslak_tarihi, kayit.taslak_model = metin, simdi, model[:60]
    kayit.guncelleme = simdi
    db.commit()
    db.refresh(kayit)
    return _yanit(t, kayit)


def _sablon_taslak(tesvik_id: int, org: Organization, db: Session, cevaplar: TaslakCevaplari | None = None) -> dict:
    from app import sablon_taslak
    t = _tesvik(db, tesvik_id)
    profil = _profil_ve_ikas(db, org)
    if profil is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                            detail="Önce Profil & Öneriler bölümünden işletme profilinizi kaydedin.")
    kayit = _kayit(db, org, tesvik_id)
    # Gönderilen cevaplar saklanır; gönderilmezse kayıtlı cevaplar kullanılır (yeniden oluşturmada kaybolmasın).
    c = cevaplar.model_dump() if cevaplar else (kayit.taslak_cevaplar if kayit else None)
    metin = sablon_taslak.uret(t, profil, _yanit(t, kayit)["maddeler"], program_cagrilari(t), c)
    sonuc = _taslagi_kaydet(db, org, t, kayit, metin, sablon_taslak.MODEL_ADI)
    if cevaplar is not None:
        kayit = _kayit(db, org, tesvik_id)
        kayit.taslak_cevaplar = c
        db.commit()
        sonuc["taslak_cevaplar"] = c
    return sonuc


@router.delete("/{tesvik_id}")
def takibi_birak(tesvik_id: int, current_org: Organization = Depends(get_current_org), db: Session = Depends(get_db)):
    kayit = _kayit(db, current_org, tesvik_id)
    if kayit is not None:
        db.delete(kayit)
        db.commit()
    return {"mesaj": "Kontrol listesi kaldırıldı."}


def _self_test() -> int:
    t = Tesvik(id=1, baslik="Deneme", kurum="KOSGEB", basvuru_sartlari=["KOBİ olmak", "KOBİ  olmak"],
               gerekli_belgeler=["Başvuru Formu", "Taahhütname"], basvuru_yeri="KBS",
               basvuru_suresi="Sürekli açık")
    m = maddeler(t)
    yeni = Tesvik(id=3, baslik="Yeni", kurum="TUBITAK", kontrol_listesi=[
        {"tur": "kural", "metin": "Önce harcama desteklenmez", "alinti": "x", "kaynak_url": "u", "dogrulandi": True},
        {"tur": "sart", "metin": "Küçük veya orta işletme", "alinti": "küçük", "kaynak_url": "u", "dogrulandi": True},
        {"tur": "adim", "metin": "Başvuruyu yap: PRODİS", "alinti": None, "kaynak_url": "u", "dogrulandi": False}])
    my = maddeler(yeni)
    kayit = BasvuruTakibi(isaretli=[my[1]["anahtar"], my[0]["anahtar"]], uygunluk_cevaplari={})
    y = _yanit(yeni, kayit)
    kontroller = [
        ("tekrar eden şart bir kez", [x["tur"] for x in m] == ["sart", "belge", "belge", "adim"]),
        ("eski yol: başvuru adımı yer + süre", m[-1]["metin"] == "Başvuruyu yap: KBS — Sürekli açık"),
        ("eski anahtarlar korunur (s:, b:)", m[0]["anahtar"].startswith("s:") and m[-1]["anahtar"].startswith("b:")),
        ("kontrol_listesi alanı esas; alıntı ve doğrulama taşınır",
         [x["tur"] for x in my] == ["kural", "sart", "adim"] and my[1]["alinti"] == "küçük" and my[2]["dogrulandi"] is False),
        ("şart işaretten 'evet'e, kural işaretlenmez, ilerleme yalnız belge/adım",
         y["maddeler"][1]["cevap"] == "evet" and not y["maddeler"][0]["isaretli"] and (y["tamamlanan"], y["toplam"]) == (0, 1)),
        ("anahtar kararlı", maddeler(t)[1]["anahtar"] == m[1]["anahtar"] and m[1]["anahtar"].startswith("b:")),
        ("metin değişince anahtar değişir", _anahtar("belge", "Başvuru Formu (yeni)") != m[1]["anahtar"]),
        ("boş kayıtta madde yok + uyarı", maddeler(Tesvik(id=2)) == [] and bool(_yanit(Tesvik(id=2), None)["uyari"])),
        ("eski tek metin alanı da okunur", _liste("Tek belge") == ["Tek belge"]),
    ]
    for ad, ok in kontroller:
        print(f"  {'OK ' if ok else 'HATA'} {ad}")
    gecen = sum(ok for _, ok in kontroller)
    print(f"\nself-test: {gecen}/{len(kontroller)} geçti")
    return 0 if gecen == len(kontroller) else 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if "--self-test" in sys.argv:
        sys.exit(_self_test())
    print(__doc__)
