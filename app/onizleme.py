"""Kayıtsız eşleşme önizlemesi (mobil tanışma akışı, 2026-12-01).

Kullanıcı hesap açmadan altı soruyu (faaliyet, il, şirket türü, çalışan sayısı aralığı, ciro aralığı, hedefler)
yanıtlar; bir "öne çıkan" ve en çok iki program daha döner. Çalışan ve ciro isteğe bağlıdır (2026-12-12): istemci
seçilen aralığın temsilî değerini yollar, eşleştirme KOBİ ölçeğini (app/kobi.py) buradan çıkarır. Hiçbir şey kaydedilmez, dışarı veri gitmez; kimlik doğrulaması olmadığı için IP hız sınırı var.

app.matching.esles birçok programa aynı skoru verir (ölçüm: ilk sıralarda 1.0 yığılması). Burada eşit skorlar,
kullanıcının hemen harekete geçebileceğine göre ayrılır; esles'in kendisi ve girişli liste değişmez.
"""
from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.basvuru_taslagi import kart_ozeti
from app.cagrilar import program_cagrilari
from app.matching import TesvikEslesmeSonucu, esles
from app.models import FinancialProfile, get_db
from app.rate_limit import ip_hiz_siniri

router = APIRouter(tags=["önizleme"])

ADET = 3
Sektor = Literal["tarim", "imalat", "perakende", "e-ticaret", "hizmet", "ihracat", "arge", "genel"]
SirketTuru = Literal["yok", "sahis", "limited", "anonim", "kooperatif"]


class OnizlemeIstegi(BaseModel):
    sektor: Sektor
    bolge: Optional[str] = Field(None, max_length=100)
    sirket_turu: Optional[SirketTuru] = None
    calisan_sayisi: Optional[int] = Field(None, ge=0, le=1_000_000)
    yillik_ciro: Optional[float] = Field(None, ge=0, le=1e13)
    hedefler: list[str] = Field(default_factory=list, max_length=12)


class OnizlemeKaydi(BaseModel):
    id: int
    kurum: str
    baslik: str
    ozet: str
    tutar: Optional[str] = None
    neden: list[str]
    basvuru_suresi: Optional[str] = None
    durum: Literal["acik_cagri", "yaklasan_cagri", "teyit_edildi", "teyit_edilmedi"]
    kaynak_url: Optional[str] = None


class OnizlemeYaniti(BaseModel):
    toplam: int
    kayitlar: list[OnizlemeKaydi]


def durum_belirle(t, cagrilar: list[dict]) -> str:
    if any(c["durum"] == "acik" for c in cagrilar):
        return "acik_cagri"
    if cagrilar:
        return "yaklasan_cagri"
    return "teyit_edildi" if t.aktif_mi is True else "teyit_edilmedi"


_DURUM_PUANI = {"acik_cagri": 3, "teyit_edildi": 2, "yaklasan_cagri": 1, "teyit_edilmedi": 0}


_SART_ISARETI = ("ŞARTLI", "BELİRLENEMEDİ")
NEDEN_UZUNLUK = 140


def sartli_mi(s: TesvikEslesmeSonucu) -> bool:
    """Uygunluğu dört soruyla belirlenemeyen program (ör. 9903: asgari yatırım, EK-3 konusu). Öne çıkarılmaz."""
    return any(i in m for m in [*s.gerekce, *s.eksik_kriterler] for i in _SART_ISARETI)


def kisa_neden(gerekceler: list[str]) -> list[str]:
    """Kart için en çok üç kısa gerekçe; uzun hukuki notlar girişli ayrıntı ekranında kalır."""
    kisalar = [g for g in gerekceler if len(g) <= NEDEN_UZUNLUK and not any(i in g for i in _SART_ISARETI)][:3]
    if any(i in g for g in gerekceler for i in _SART_ISARETI):
        kisalar.append("Ek şartları var; başvurmadan önce kontrol edin.")
    return kisalar


def sirala(sonuclar: list[TesvikEslesmeSonucu], sektor: str) -> list[tuple[TesvikEslesmeSonucu, str]]:
    """Koşulsuz olanlar önce, sonra skor; eşitlikte: başvurulabilirlik, kayıtta kullanıcının sektörünün açıkça yazması, tutar bilgisi.
    Kararlı sıralama: hâlâ eşit olanlar esles'in (kurum çeşitlendirmeli) sırasını korur."""
    isaretli = []
    for s in sonuclar:
        t = s.tesvik
        durum = durum_belirle(t, program_cagrilari(t, kapanmis_en_cok=0))
        sektorler = {x.lower() for x in (t.uygunluk_kriterleri or {}).get("sektorler", [])}
        anahtar = (not sartli_mi(s), round(s.skor, 3), _DURUM_PUANI[durum], sektor in sektorler, bool(t.tesvil_tutari))
        isaretli.append((anahtar, s, durum))
    isaretli.sort(key=lambda x: x[0], reverse=True)
    return [(s, durum) for _, s, durum in isaretli]


@router.post("/api/onizleme", response_model=OnizlemeYaniti,
             dependencies=[Depends(ip_hiz_siniri(20, ad="onizleme"))])
def onizleme(istek: OnizlemeIstegi, db: Session = Depends(get_db)):
    # Oturuma EKLENMEYEN geçici profil: esles yalnızca alanlarını okur.
    profil = FinancialProfile(
        sektor=istek.sektor, bolge=(istek.bolge or "").strip() or None, sirket_turu=istek.sirket_turu,
        calisan_sayisi=istek.calisan_sayisi, yillik_ciro=istek.yillik_ciro,
        hedefler=[h.strip().lower()[:40] for h in istek.hedefler if h.strip()] or None,
    )
    sonuclar = esles(profil, db, limit=1000)
    kayitlar = [
        OnizlemeKaydi(
            id=s.tesvik.id, kurum=s.tesvik.kurum, baslik=s.tesvik.baslik, ozet=kart_ozeti(s.tesvik.ozet),
            tutar=s.tesvik.tesvil_tutari, neden=kisa_neden(s.gerekce), basvuru_suresi=s.tesvik.basvuru_suresi,
            durum=durum, kaynak_url=s.tesvik.kaynak_url,
        )
        for s, durum in sirala(sonuclar, istek.sektor)[:ADET]
    ]
    return OnizlemeYaniti(toplam=len(sonuclar), kayitlar=kayitlar)
