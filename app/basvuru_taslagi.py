"""Başvuru ön taslağı (2026-10-08): seçilen teşvik için kullanıcının profilinden, dil modeliyle düzenlenebilir bir
başvuru metni taslağı üretir (app/llm_saglayici: kendi sunucumuzdaki model ya da, kuruluş açtıysa, Anthropic —
2026-10-27'den beri yalnız bu amaçla). Evrak hazırlama desteğinin ikinci adımı (ilki: app/basvuru_listesi.py).

Resmî form şablonu olan programda (app/form_sablonlari.py: TÜBİTAK 1501/1507 AGY100, KOSGEB Kapasite Geliştirme)
taslak formun KENDİ bölümlerine göre yazılır (A.3, B.1 … / 2.11 … 2.20); şablonu olmayanda beş genel başlık.
Sihirbaz cevapları (proje adı, özet, gerekçe, faaliyetler, bütçe) bağlama girer; model bunları kullanır.

Sınırlar (bilerek):
  - Resmi başvuru formu DEĞİLDİR; kurumun güncel formuna aktarılacak metin taslağıdır. Bu, metnin başında yazar.
  - Model yalnızca verilen bilgiyi kullanır; bilinmeyen her şey "[DOLDURUN: ...]" olarak bırakılır, rakam uydurulmaz.
  - "Hazırlanacak belgeler ve şartlar" bölümü modelden DEĞİL, kontrol listesinden (kaydın kendi alanlarından) eklenir.
  - Profil yalnız kuruluşun açtığı sağlayıcıya gider (kendi sunucumuz ya da Anthropic; llm_saglayici.riza_gecerli_mi);
    çağıran uç nokta denetler. Danışman yanıtı bu modülden geçmez.
  - Modelin metni app/dayanak.py ile denetlenir: bağlamda olmayan tutar/oran/tarih/URL varsa taslak verilmez.

Maliyet: tek çağrı; girdi ~2-3 bin, çıktı en çok TASLAK_MAX_TOKENS token. Kuruluş başına günlük sınır uç noktada.

    python -m app.basvuru_taslagi --self-test      (ağ yok, ücretsiz)
"""
from __future__ import annotations

import logging
import sys

from app import dayanak, llm_saglayici
from app.form_sablonlari import form as resmi_form
from app.models import Tesvik

logger = logging.getLogger(__name__)

TASLAK_MAX_TOKENS = 12000   # düşünen modellerde düşünme de bütçeden düşer
BASLIK_NOTU = ("> **Ön taslak — resmi başvuru formu değildir.** Bu metni kurumun güncel başvuru formuna aktarın; "
               "[DOLDURUN: …] ile işaretli yerleri kendi bilgilerinizle tamamlayın ve tüm rakamları kontrol edin.")
BOLUMLER = ("1. İşletme tanıtımı", "2. Projenin amacı ve gerekçesi", "3. Yapılacak faaliyetler ve takvim",
            "4. Tahmini bütçe kalemleri", "5. Beklenen çıktılar ve etkiler")

def sistem_istemi(bolumler: tuple[str, ...] | list[str], form_adi: str | None = None) -> str:
    """Sistem istemi: başlıklar resmî formun bölümleri (form_adi verilirse) ya da beş genel başlık."""
    basliklar = chr(10).join("  ## " + b for b in bolumler)
    form_kurali = (f"- Başlıklar {form_adi} formunun kendi bölümleridir; her bölüme formun istediği içeriği yaz "
                   "(BAĞLAM'daki 'ne yazılmalı' açıklaması). Tablo isteyen bölümde tabloyu Markdown ile kur, "
                   "hücreleri bağlamda yoksa [DOLDURUN] bırak."
                   if form_adi else "- Resmi form alan adlarını bilmiyorsun; genel başlıklar kullan.")
    uzunluk = "900-1600" if form_adi else "500-900"
    return f"""Sen Türk devlet teşviklerine başvuru hazırlayan KOBİ'lere yardım eden bir başvuru yazımı asistanısın.
Görevin: verilen teşvik programı ve işletme profili için Türkçe, düzenlenebilir bir başvuru metni ÖN TASLAĞI yazmak.

Kurallar:
- Yalnızca BAĞLAM'daki bilgileri kullan. Bağlamda olmayan rakam, tarih, unvan, kişi adı, ürün, müşteri, ciro
  büyümesi, istihdam sayısı UYDURMA. Bilinmeyen her şeyi "[DOLDURUN: ne yazılmalı]" olarak bırak.
- Sihirbaz cevapları kullanıcının kendi beyanıdır: proje adı, özet, gerekçe, faaliyet ve bütçe kalemlerini oradan al.
- Hiçbir hesap yapma: toplam, oran, yüzde ya da destek tutarı yalnız bağlamda "hesaplandı" diye verildiyse aynen
  kullanılır; verilmediyse o yer [DOLDURUN] kalır.
- Programın uygunluğunu garanti etme; "uygundur" yerine "şartları karşıladığını belirtin/teyit edin" gibi yaz.
{form_kurali}
- Çıktı yalnızca Markdown olsun ve tam olarak şu başlıkları bu sırayla içersin (## ile):
{basliklar}
- Bütçe bölümünde tutar varsa yalnızca bağlamdaki program tavanı/oranı ve sihirbaz bütçesiyle sınırla; bilinmeyen
  kalem tutarlarını [DOLDURUN] bırak.
- Profilde İKAS mağaza verisi (sipariş sayısı, ciro, yurt dışı teslimat) varsa işletme tanıtımında ve ihracat
  göstergelerinde kullan; kaynağını "e-ticaret mağaza kayıtlarına göre" diye belirt ve resmi belgeyle (fatura,
  gümrük beyannamesi/ETGB) teyit edilmesi gerektiğini yaz. Döviz tutarlarını TL'ye çevirme.
- Toplam uzunluk {uzunluk} kelime. Giriş/kapanış cümlesi, kendinden söz etme yok."""


SISTEM = sistem_istemi(BOLUMLER)


def _liste(deger) -> list[str]:
    if not deger:
        return []
    return [deger] if isinstance(deger, str) else [str(x) for x in deger if str(x).strip()]


def _cumle_mi(satir: str) -> bool:
    """Menü/başlık satırı değil, cümle mi: en az 6 kelime VE kelimelerin çoğu küçük harfle başlıyor (menüdeki program
    adları "YÖNDE - Yönderlik ve Değerlendirme Destek Programı" gibi başlık düzenindedir)."""
    kelimeler = [k for k in satir.split() if k[:1].isalpha()]
    if len(satir.split()) < 6 or not kelimeler:
        return False
    buyuk = sum(k[:1].isupper() for k in kelimeler)
    return buyuk / len(kelimeler) < 0.6


def _temiz_ozet(ozet: str | None) -> str:
    """Kazınmış özetlerde site menüsü (program adları listesi, "+ - 0" düğmeleri) var (ölçüm 2026-10-08: kayıt 8, 9,
    49). Yalnızca cümle satırları alınır; kalan yoksa özet bağlama girmez."""
    return " ".join(s.strip() for s in (ozet or "").splitlines() if _cumle_mi(s))


def _kisalt(metin: str, sinir: int) -> str:
    """Sınırı aşan metni son cümle sonunda keser (ortadan kesik "1812 k" gibi parçalar modele gitmesin)."""
    if len(metin) <= sinir:
        return metin
    kesik = metin[:sinir]
    nokta = max(kesik.rfind(". "), kesik.rfind("; "))
    return (kesik[:nokta + 1] if nokta > sinir // 2 else kesik.rsplit(" ", 1)[0]) + " […]"


def kart_ozeti(ozet: str | None, sinir: int = 320) -> str:
    """Eşleşme ve arama kartındaki özet: menü satırları atılmış, cümle sonunda kısaltılmış metin. Cümle kalmazsa boş
    döner ve kart özetsiz gösterilir; başka alana (detay, hedef kitle) geri düşülmez, çünkü onların ilk cümlesi çoğu
    kayıtta başka programın ya da kurumun genel metnidir (ölçüm 2026-10-08)."""
    return _kisalt(_temiz_ozet(ozet), sinir)


_PARA_ALANI = ("ciro", "tutar", "satış", "satis", "toplam", "hasılat", "hasilat")


def _deger_metni(anahtar: str, deger) -> str:
    """Para alanları dayanak denetiminin tanıdığı biçimde ("14.500.000 TL"): model tutarı ayraçla yazınca bağlamdaki
    ham sayıyla eşleşmiyordu (canlı deneme 2026-10-27: ciro ve bütçe kalemleri 'bağlamda yok' sayıldı)."""
    from app.sablon_taslak import _tl
    if isinstance(deger, (int, float)) and not isinstance(deger, bool) and any(x in anahtar.lower() for x in _PARA_ALANI):
        return _tl(deger)
    return str(deger)


def _butce_satirlari(t: Tesvik | None, cevaplar: dict) -> list[str]:
    """Bütçe kalemleri TL biçiminde + toplam ve (oran seçildiyse) talep edilebilecek destek KODDA hesaplanır; model
    hesap yapmaz (canlı deneme 2026-10-27: model toplamı ve %60 ile desteği kendi hesapladı, oran yanlıştı ve
    dayanak denetimi taslağı attı). Şablon taslağıyla aynı kural: oran kayıttaki seçeneklerden, üst limit kayıttan."""
    from app.sablon_taslak import _tl, oran_secenekleri
    kalemler = []
    for k in cevaplar.get("butce") or []:
        if not isinstance(k, dict):
            continue
        try:
            tutar = float(k.get("tutar") or 0)
        except (TypeError, ValueError):
            continue
        if (k.get("kalem") or "").strip() and tutar > 0:
            kalemler.append((k["kalem"].strip(), tutar))
    if not kalemler:
        return []
    satir = [f"- bütçe kalemi: {ad} — {_tl(x)}" for ad, x in kalemler]
    toplam = sum(x for _, x in kalemler)
    satir.append(f"- bütçe toplamı (hesaplandı): {_tl(toplam)}")
    oran = cevaplar.get("destek_orani")
    oranlar = oran_secenekleri(t) if t is not None else []
    if oran is not None and float(oran) in oranlar:
        destek = toplam * float(oran) / 100
        limit = getattr(t, "tutari_max", None)
        if limit and destek > limit:
            satir.append(f"- talep edilebilecek destek (hesaplandı, %{float(oran):g} ile, kayıttaki üst limit "
                         f"{_tl(limit)} ile sınırlandı): {_tl(limit)}")
        else:
            satir.append(f"- talep edilebilecek destek (hesaplandı, {_tl(toplam)} × %{float(oran):g}): {_tl(destek)}")
    else:
        satir.append("- talep edilebilecek destek: hesaplanmadı (destek oranı seçilmedi); taslakta [DOLDURUN] bırak")
    return satir


def _cevap_satirlari(cevaplar: dict | None, t: Tesvik | None = None) -> list[str]:
    """Sihirbaz cevapları (app/sablon_taslak.sorular biçimi) bağlam satırları olarak; boşlar atlanır, para alanları
    TL biçiminde, bütçe toplamı ve destek tutarı hesaplanmış olarak."""
    if not cevaplar:
        return []
    if hasattr(cevaplar, "model_dump"):   # uç noktanın Pydantic modeli (TaslakCevaplari) ya da saklı JSON sözlüğü
        cevaplar = cevaplar.model_dump(exclude_none=True)
    satir = _butce_satirlari(t, cevaplar)
    for anahtar, deger in cevaplar.items():
        if deger in (None, "", [], {}) or anahtar in ("butce", "destek_orani"):
            continue
        if isinstance(deger, dict):
            satir += [f"- {anahtar} / {k}: {_deger_metni(k, v)}" for k, v in deger.items() if v not in (None, "", [], {})]
        elif isinstance(deger, list):
            for x in deger:
                if isinstance(x, dict):
                    satir.append("- " + anahtar + ": " + "; ".join(f"{k}: {_deger_metni(k, v)}" for k, v in x.items()
                                                                   if v not in (None, "", [], {})))
                elif x not in (None, ""):
                    satir.append(f"- {anahtar}: {x}")
        else:
            satir.append(f"- {anahtar}: {_deger_metni(anahtar, deger)}")
    return satir


def baglam(t: Tesvik, profil: dict, form: dict | None = None, cevaplar: dict | None = None) -> str:
    satirlar = [f"PROGRAM: {t.baslik} ({t.kurum})"]
    if form:
        satirlar.append(f"FORM: {form['ad']}\nFORM BÖLÜMLERİ (başlık — ne yazılmalı):")
        satirlar += [f"- {b} — {i}" for _, b, i in form["bolumler"]]
        if form.get("tablolar"):
            satirlar.append("Formda ayrıca doldurulacak tablolar: " + "; ".join(form["tablolar"]))
    for etiket, deger in (("Özet", _temiz_ozet(t.ozet)), ("Tutar/oran", t.tesvil_tutari),
                          ("Hesaplama", t.tutari_hesaplama_formulu), ("Başvuru yeri", t.basvuru_yeri),
                          ("Başvuru dönemi", t.basvuru_suresi), ("Destek süresi", t.destek_verilme_suresi)):
        if deger:
            satirlar.append(f"{etiket}: {_kisalt(str(deger), 600)}")
    for etiket, deger in (("Şartlar", t.basvuru_sartlari), ("Gerekli belgeler", t.gerekli_belgeler)):
        if _liste(deger):
            satirlar.append(f"{etiket}: " + _kisalt("; ".join(_liste(deger)), 1200))
    profil_satirlari = [f"- {k}: {_deger_metni(k, v)}" for k, v in profil.items() if v not in (None, "", [], {})]
    satirlar.append("İŞLETME PROFİLİ:\n" + ("\n".join(profil_satirlari) or "(profil alanları boş)"))
    cevap_satirlari = _cevap_satirlari(cevaplar, t)
    if cevap_satirlari:
        satirlar.append("SİHİRBAZ CEVAPLARI (kullanıcının beyanı):\n" + "\n".join(cevap_satirlari))
    return "\n".join(satirlar)


def belgeler_bolumu(maddeler: list[dict]) -> str:
    """Kontrol listesinden deterministik bölüm (modelden değil)."""
    if not maddeler:
        return ("## 6. Hazırlanacak belgeler ve şartlar\n\nBu program için şart/belge bilgisi sistemimizde yok; "
                "kurumun resmi sayfasından kontrol edin.")
    satir = ["## 6. Hazırlanacak belgeler ve şartlar", "", "Kontrol listenizden; kurumun güncel listesiyle teyit edin.", ""]
    satir += [f"- [{'x' if m.get('isaretli') else ' '}] {m['metin']}" for m in maddeler]
    return "\n".join(satir)


def birlestir(model_metni: str, maddeler: list[dict]) -> str:
    return f"{BASLIK_NOTU}\n\n{model_metni.strip()}\n\n{belgeler_bolumu(maddeler)}\n"


class TaslakHatasi(Exception):
    """Kullanıcıya gösterilebilir hata (anahtar yok, çağrı başarısız, boş yanıt)."""


def _llm_istek(sistem: str, kullanici: str) -> tuple[str, dict]:
    """Tek dış model çağrısı. Testler bu fonksiyonu yamar (ağ yok)."""
    return llm_saglayici.tamamla(sistem, kullanici, max_tokens=TASLAK_MAX_TOKENS)


def uret(t: Tesvik, profil: dict, maddeler: list[dict], cevaplar: dict | None = None) -> tuple[str, dict]:
    if not llm_saglayici.etkin_mi(amac="taslak"):
        raise TaslakHatasi("Yapay zekâ servisi bu sunucuda yapılandırılmamış; şablon taslağını kullanın.")
    form = resmi_form(t.id)
    sistem = sistem_istemi([b for _, b, _ in form["bolumler"]], form["ad"]) if form else SISTEM
    kullanici = f"BAĞLAM:\n{baglam(t, profil, form, cevaplar)}\n\nBu program için başvuru ön taslağını yaz."
    try:
        metin, kullanim = _llm_istek(sistem, kullanici)
    except Exception as e:  # ağ, kota, anahtar, zaman aşımı, kesik yanıt
        logger.warning("Taslak üretilemedi (tesvik=%s): %s: %s", t.id, type(e).__name__, e)
        raise TaslakHatasi("Taslak şu anda üretilemedi; birkaç dakika sonra tekrar deneyin.") from e
    if not metin:
        raise TaslakHatasi("Yapay zekâ boş yanıt döndürdü; tekrar deneyin.")
    sorunlar = dayanak.denetle(metin, kullanici + "\n" + sistem)
    if sorunlar:
        logger.warning("Taslak dayanak denetiminden geçmedi (tesvik=%s): %s", t.id, "; ".join(sorunlar[:5]))
        raise TaslakHatasi("Yapay zekâ taslağı kayıtlarda olmayan bilgi içerdiği için gösterilmedi; şablon taslağını "
                           "kullanın ya da tekrar deneyin.")
    logger.info("Taslak üretildi (tesvik=%s, giriş=%s, çıkış=%s token)", t.id, kullanim.get("giris"),
                kullanim.get("cikis"))
    return birlestir(metin, maddeler), kullanim


def _self_test() -> int:
    t = Tesvik(id=9, kurum="KOSGEB", baslik="Küresel Rekabetçilik", ozet="İhracat odaklı büyüme",
               tesvil_tutari="5 milyon TL'ye kadar", basvuru_sartlari=["KOBİ olmak"], gerekli_belgeler=["Başvuru Formu"])
    b = baglam(t, {"sektör": "imalat", "çalışan sayısı": 18, "NACE kodu": None})
    maddeler = [{"tur": "sart", "metin": "KOBİ olmak", "isaretli": True},
                {"tur": "belge", "metin": "Başvuru Formu", "isaretli": False}]
    tam = birlestir("## 1. İşletme tanıtımı\nmetin", maddeler)
    kontroller = [
        ("bağlam programı ve profili içerir", "Küresel Rekabetçilik" in b and "çalışan sayısı: 18" in b),
        ("boş profil alanı bağlama girmez", "NACE kodu" not in b),
        ("sistem istemi beş başlığı sayar", all(x in SISTEM for x in BOLUMLER)),
        ("taslak uyarı notuyla başlar", tam.startswith("> **Ön taslak")),
        ("belgeler bölümü listeden, işaretleriyle", "- [x] KOBİ olmak" in tam and "- [ ] Başvuru Formu" in tam),
        ("listesiz programda uyarı", "resmi sayfasından" in belgeler_bolumu([])),
        ("menü satırları özetten atılır",
         _temiz_ozet("Kapasite Geliştirme Destek Programı\nYÖNDE - Yönderlik ve Değerlendirme Destek Programı\n+\n0\n"
                     "1812 ile girişimcilerin iş fikirlerini teşebbüse dönüştürmesi amaçlanır") ==
         "1812 ile girişimcilerin iş fikirlerini teşebbüse dönüştürmesi amaçlanır"),
        ("uzun metin cümle sonunda kesilir", _kisalt("Birinci cümle burada. İkinci cümle uzun " * 3, 70)
         .endswith("burada. […]")),
        ("yalnız menü olan özet kartta boş", kart_ozeti("Girişimci Destek Programı\nKapasite Geliştirme Destek Programı") == ""),
        ("kart özeti sınırı aşmaz", len(kart_ozeti("Bu program işletmelerin ihracat kapasitesini artırır. " * 20)) <= 324),
        ("resmî form bölümleri sistem istemine girer",
         "## A.3 Proje Kısa Tanıtımı" in sistem_istemi([b for _, b, _ in resmi_form(34)["bolumler"]], "AGY100")
         and "formunun kendi bölümleridir" in sistem_istemi(["x"], "F") and "genel başlıklar" in SISTEM),
        ("sihirbaz cevapları bağlama girer, boşlar atlanır",
         "SİHİRBAZ CEVAPLARI" in baglam(t, {}, None, {"proje_adi": "Glutensiz hat", "gerekce": {"ihtiyac": "", "neden": "x"},
                                                       "butce": [{"aciklama": "fırın", "tutar": 250000}], "bos": ""})
         and "- gerekce / neden: x" in baglam(t, {}, None, {"gerekce": {"ihtiyac": "", "neden": "x"}})
         and "ihtiyac" not in baglam(t, {}, None, {"gerekce": {"ihtiyac": ""}})
         and "- bütçe kalemi: fırın — 250.000 TL" in baglam(t, {}, None, {"butce": [{"kalem": "fırın", "tutar": 250000}]})),
        ("bütçe toplamı ve destek kodda hesaplanır, para alanları TL biçiminde",
         "- bütçe toplamı (hesaplandı): 2.120.000 TL" in baglam(t, {"yıllık ciro": 14500000}, None,
                                                                 {"butce": [{"kalem": "a", "tutar": 320000},
                                                                            {"kalem": "b", "tutar": 1800000}]})
         and "- yıllık ciro: 14.500.000 TL" in baglam(t, {"yıllık ciro": 14500000})
         and "hesaplanmadı" in baglam(t, {}, None, {"butce": [{"kalem": "a", "tutar": 1}]})),
        ("form bağlamı bölüm açıklamalarını ve tabloları sayar",
         "FORM BÖLÜMLERİ" in baglam(t, {}, resmi_form(8)) and "2.3 Proje konusu ürüne" in baglam(t, {}, resmi_form(8))
         and "FORM" not in baglam(t, {})),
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
