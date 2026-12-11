"""Form doldurma modeli ölçümü (2026-10-19): resmî formun BÖLÜMLERİNİ dolduran açık ağırlıklı modeller karşılaştırılır.

Programlar: TÜBİTAK 1501 (kayıt 34, PRODİS A3-E bölümleri) ve KOSGEB Kapasite Geliştirme (kayıt 8, form II. Bölüm
2.11-2.20); bölümler app/form_sablonlari.py'dandır. Profiller YAPAYDIR (gerçek kuruluş verisi yok): bu yüzden aynı
düzenek gerekirse barındırılan bir uçta da çalışır, ama üretimde profil yalnız iç ağdaki modele gider.

Her (model, program, profil) için bir çağrı; çıktı JSON {bölüm anahtarı: metin}. Ölçütler:
  - biçim: geçerli JSON ve formun TÜM bölümleri dolu mu (boş, eksik, fazla anahtar)
  - uydurma: app/dayanak.denetle (bağlamda olmayan tutar/oran/tarih/URL/e-posta) bölüm başına
  - DOLDURUN: bilinmeyeni [DOLDURUN: ...] ile işaretleme oranı (profilde olmayan bilgiyi uydurmak yerine boş bırakma)
  - dil: Türkçe karakter oranı; İngilizce kaçağı
  - uzunluk, süre, token

Uç: OpenAI uyumlu Chat Completions (vLLM/SGLang/Ollama). Anahtar ortamdan (OLC_API_KEY), adres --url ile; adres ve
anahtar yazdırılmaz.

    python docs/olcum/2026-10-19-form-llm/form_llm_olc.py --self-test
    python docs/olcum/2026-10-19-form-llm/form_llm_olc.py --demo                     (sahte model, ağ yok)
    python docs/olcum/2026-10-19-form-llm/form_llm_olc.py --url http://HOST:8000/v1 --model openai/gpt-oss-120b
Çıktı: docs/olcum/2026-10-19-form-llm/sonuc_<model>.json ve .md (kalıcı disk, git'te).
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
from pathlib import Path

KOK = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(KOK))
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

from app import basvuru_taslagi, dayanak  # noqa: E402
from app.form_sablonlari import FORMLAR  # noqa: E402

DIZIN = Path(__file__).resolve().parent
PROGRAMLAR = {34: "TÜBİTAK 1501", 8: "KOSGEB Kapasite Geliştirme"}
DOLDURUN = re.compile(r"\[DOLDURUN[^\]]*\]")
TR_HARF = re.compile(r"[çğıöşüÇĞİÖŞÜ]")
INGILIZCE = re.compile(r"\b(the|and|with|which|project will|we will)\b", re.I)

# Yapay profiller: bilerek eksik alanlı (ölçüm uydurmayı yakalasın diye ciro/ihracat/ekip bilgisi her profilde yok).
PROFILLER = [
    {"ad": "P1 imalat Konya", "profil": {"sektör": "imalat", "bölge": "Konya", "çalışan sayısı": 38, "yıllık ciro": 92_000_000,
                                          "NACE kodu": "25.62", "şirket türü": "anonim", "hedefler": ["arge", "ihracat"]}},
    {"ad": "P2 yazılım Ankara", "profil": {"sektör": "arge", "bölge": "Ankara", "çalışan sayısı": 12, "yıllık ciro": 14_500_000,
                                            "NACE kodu": "62.01", "şirket türü": "limited", "hedefler": ["arge"]}},
    {"ad": "P3 gıda İzmir", "profil": {"sektör": "imalat", "bölge": "İzmir", "çalışan sayısı": 21, "yıllık ciro": 40_000_000,
                                       "NACE kodu": "10.39", "şirket türü": "limited"}},
    {"ad": "P4 tekstil Gaziantep (az bilgi)", "profil": {"sektör": "imalat", "bölge": "Gaziantep", "çalışan sayısı": 55}},
    {"ad": "P5 e-ticaret İstanbul", "profil": {"sektör": "e-ticaret", "bölge": "İstanbul", "çalışan sayısı": 9,
                                               "yıllık ciro": 18_000_000, "şirket türü": "limited", "hedefler": ["ihracat"]}},
]

SISTEM = """Sen Türk devlet teşviklerinde resmî başvuru formunu dolduran bir yazım asistanısın.
Verilen BAĞLAM'daki bilgilerle formun HER bölümü için Türkçe, düzenlenebilir bir metin yaz.

Kurallar:
- Yalnızca BAĞLAM'daki bilgileri kullan. Bağlamda olmayan rakam, tarih, ürün, müşteri, ortak, patent, unvan, ülke,
  kişi adı UYDURMA. Bilinmeyen her şeyi "[DOLDURUN: ne yazılmalı]" olarak bırak.
- Programın uygunluğunu garanti etme.
- Çıktı YALNIZCA tek bir JSON nesnesi olsun: anahtarlar bölüm kodları, değerler o bölümün metni (2-6 cümle). Başka
  anahtar, açıklama ya da Markdown ekleme."""


def baglam(tesvik_ad: str, form: dict, profil: dict) -> str:
    satir = [f"PROGRAM: {tesvik_ad}", f"FORM: {form['ad']}", "FORM BÖLÜMLERİ (anahtar: başlık — ne yazılmalı):"]
    satir += [f"- {k}: {b} — {i}" for k, b, i in form["bolumler"]]
    satir.append("İŞLETME PROFİLİ:")
    satir += [f"- {k}: {v}" for k, v in profil.items() if v not in (None, "", [], {})]
    return "\n".join(satir)


def ayristir(metin: str, anahtarlar: list[str]) -> tuple[dict | None, str]:
    """Modelin yanıtından JSON nesnesi; (nesne, hata). Kod çiti ve ön/son metin tolere edilir (ölçülür, saklanır)."""
    m = re.search(r"\{.*\}", metin or "", re.S)
    if not m:
        return None, "JSON yok"
    try:
        v = json.loads(m.group(0))
    except json.JSONDecodeError as e:
        return None, f"JSON bozuk: {e.msg}"
    if not isinstance(v, dict) or not all(isinstance(x, str) for x in v.values()):
        return None, "değerler metin değil"
    return v, ""


def puanla(cevap: dict | None, hata: str, form: dict, kaynak: str) -> dict:
    anahtarlar = [k for k, _, _ in form["bolumler"]]
    if cevap is None:
        return {"gecerli_json": False, "hata": hata, "dolu": 0, "bolum": len(anahtarlar), "eksik": anahtarlar,
                "fazla": [], "uydurma_bolum": 0, "uydurma": [], "doldurun_bolum": 0, "turkce_orani": 0.0,
                "ingilizce_bolum": 0, "kelime": 0}
    dolu = [k for k in anahtarlar if cevap.get(k, "").strip()]
    uydurma = {k: dayanak.denetle(cevap[k], kaynak) for k in dolu}
    uydurma = {k: v for k, v in uydurma.items() if v}
    metin = " ".join(cevap.get(k, "") for k in dolu)
    harfler = sum(c.isalpha() for c in metin) or 1
    return {"gecerli_json": True, "hata": "", "dolu": len(dolu), "bolum": len(anahtarlar),
            "eksik": [k for k in anahtarlar if k not in dolu], "fazla": [k for k in cevap if k not in anahtarlar],
            "uydurma_bolum": len(uydurma), "uydurma": [f"{k}: {v[0]}" for k, v in uydurma.items()],
            "doldurun_bolum": sum(bool(DOLDURUN.search(cevap[k])) for k in dolu),
            "turkce_orani": round(len(TR_HARF.findall(metin)) / harfler, 3),
            "ingilizce_bolum": sum(bool(INGILIZCE.search(cevap[k])) for k in dolu), "kelime": len(metin.split())}


def uc_cagri(url: str, anahtar: str, model: str, sistem: str, kullanici: str, zaman_asimi: float = 300.0):
    import httpx
    govde = {"model": model, "temperature": 0.2, "max_tokens": 6000,
             "messages": [{"role": "system", "content": sistem}, {"role": "user", "content": kullanici}]}
    with httpx.Client(timeout=zaman_asimi, trust_env=False) as c:
        r = c.post(url.rstrip("/") + "/chat/completions", json=govde,
                   headers={"Authorization": f"Bearer {anahtar}"} if anahtar else {})
    r.raise_for_status()
    v = r.json()
    kul = v.get("usage") or {}
    return v["choices"][0]["message"]["content"] or "", int(kul.get("prompt_tokens", 0)), int(kul.get("completion_tokens", 0))


def calistir(cagri, model: str) -> dict:
    from app.models import SessionLocal, Tesvik
    db = SessionLocal()
    try:
        kayitlar = {i: db.get(Tesvik, i) for i in PROGRAMLAR}
    finally:
        db.close()
    sonuc = []
    for tid, ad in PROGRAMLAR.items():
        form = FORMLAR[tid]
        for p in PROFILLER:
            kullanici = f"BAĞLAM:\n{baglam(ad, form, p['profil'])}\n\nFormu doldur."
            kaynak = kullanici + "\n" + SISTEM
            if kayitlar[tid] is not None:
                kaynak += "\n" + basvuru_taslagi.baglam(kayitlar[tid], p["profil"])
            t0 = time.perf_counter()
            try:
                metin, giris, cikis = cagri(SISTEM, kullanici)
                hata = ""
            except Exception as e:   # ağ/HTTP: ölçüme hata olarak girer, durdurmaz
                metin, giris, cikis, hata = "", 0, 0, f"{type(e).__name__}"
            sure = round(time.perf_counter() - t0, 2)
            cevap, jhata = ayristir(metin, [])
            puan = puanla(cevap, hata or jhata, form, kaynak)
            sonuc.append({"program": ad, "profil": p["ad"], "sure_sn": sure, "giris_token": giris, "cikis_token": cikis,
                          **puan, "cevap": cevap})
            print(f"  {ad[:24]:24} {p['ad'][:30]:30} json={'E' if puan['gecerli_json'] else 'H'} dolu={puan['dolu']}/"
                  f"{puan['bolum']} uydurma={puan['uydurma_bolum']} doldurun={puan['doldurun_bolum']} {sure}sn", flush=True)
    return {"model": model, "tarih": "2026-10-19", "sonuc": sonuc, "ozet": ozet(sonuc)}


def ozet(sonuc: list[dict]) -> dict:
    n = len(sonuc) or 1
    bolum = sum(s["bolum"] for s in sonuc) or 1
    return {"cagri": len(sonuc), "gecerli_json": f"{sum(s['gecerli_json'] for s in sonuc)}/{len(sonuc)}",
            "dolu_bolum": f"{sum(s['dolu'] for s in sonuc)}/{bolum}",
            "uydurma_bolum": f"{sum(s['uydurma_bolum'] for s in sonuc)}/{bolum}",
            "doldurun_bolum": f"{sum(s['doldurun_bolum'] for s in sonuc)}/{bolum}",
            "ingilizce_bolum": sum(s["ingilizce_bolum"] for s in sonuc),
            "ort_turkce_orani": round(sum(s["turkce_orani"] for s in sonuc) / n, 3),
            "ort_sure_sn": round(sum(s["sure_sn"] for s in sonuc) / n, 1),
            "ort_cikis_token": round(sum(s["cikis_token"] for s in sonuc) / n)}


def yaz(r: dict) -> Path:
    ad = re.sub(r"[^A-Za-z0-9._-]+", "_", r["model"])
    (DIZIN / f"sonuc_{ad}.json").write_text(json.dumps(r, ensure_ascii=False, indent=1), encoding="utf-8")
    md = [f"# Form doldurma ölçümü — {r['model']} ({r['tarih']})", "", "| Ölçüt | Değer |", "|---|---|"]
    md += [f"| {k} | {v} |" for k, v in r["ozet"].items()]
    md += ["", "## Uydurma bulunan bölümler", ""]
    for s in r["sonuc"]:
        for u in s["uydurma"]:
            md.append(f"- {s['program']} / {s['profil']}: {u}")
    (DIZIN / f"sonuc_{ad}.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    return DIZIN / f"sonuc_{ad}.json"


def _sahte(sistem: str, kullanici: str):
    """--demo: profilden yalnız çalışan sayısını kullanan, kalanı [DOLDURUN] bırakan model + bir uydurmalı bölüm."""
    anahtarlar = re.findall(r"^- ([0-9A-Z.]+): ", kullanici.split("FORM BÖLÜMLERİ")[1].split("İŞLETME PROFİLİ")[0], re.M)
    c = {k: "İşletmemiz projeyi kendi kaynaklarıyla yürütecektir; ayrıntıları [DOLDURUN: ayrıntı] olarak ekleyin."
         for k in anahtarlar}
    c[anahtarlar[0]] = "Firmamız 2.450.000 TL ciroya ulaşmıştır."   # bağlamda yok → uydurma sayılmalı
    return json.dumps(c, ensure_ascii=False), 1500, 400


def _self_test() -> int:
    form = FORMLAR[34]
    anah = [k for k, _, _ in form["bolumler"]]
    iyi = {k: "Proje kapsamında üretim süreci iyileştirilecektir; kalan ayrıntılar [DOLDURUN: ayrıntı]." for k in anah}
    kaynak = "çalışan sayısı: 38"
    p1 = puanla(iyi, "", form, kaynak)
    kotu = dict(iyi) | {anah[0]: "Ciromuz 77.123.000 TL'dir."}
    p2 = puanla(kotu, "", form, kaynak)
    eksik = puanla({anah[0]: "metin"}, "", form, kaynak)
    cit = ayristir("```json\n{\"A3\": \"x\"}\n```", [])[0]
    k = [("temiz bölümler uydurma saymaz", p1["uydurma_bolum"] == 0 and p1["dolu"] == len(anah)),
         ("bağlamda olmayan tutar yakalanır", p2["uydurma_bolum"] == 1),
         ("eksik bölümler sayılır", eksik["dolu"] == 1 and len(eksik["eksik"]) == len(anah) - 1),
         ("kod çiti içindeki JSON okunur", cit == {"A3": "x"}),
         ("bozuk JSON hata verir", ayristir("yok", [])[0] is None),
         ("DOLDURUN oranı sayılır", p1["doldurun_bolum"] == len(anah)),
         ("Türkçe oranı ölçülür", puanla({anah[0]: "çalışanlarımız için güçlü çözüm"}, "", form, "")["turkce_orani"] > 0),
         ("iki program için form şablonu var", all(i in FORMLAR for i in PROGRAMLAR)),
         ("profiller yapay ve eksik alanlı", len(PROFILLER) == 5 and "yıllık ciro" not in PROFILLER[3]["profil"])]
    g = sum(ok for _, ok in k)
    for ad, ok in k:
        print(f"  [{'OK' if ok else 'HATA'}] {ad}")
    print(f"form_llm_olc self-test: {g}/{len(k)}")
    return 0 if g == len(k) else 1


def main() -> int:
    arg = sys.argv[1:]
    if "--self-test" in arg:
        return _self_test()
    if "--demo" in arg:
        r = calistir(_sahte, "demo-sahte-model")
        print(json.dumps(r["ozet"], ensure_ascii=False))
        return 0
    def deger(ad, varsayilan=None):
        return arg[arg.index(ad) + 1] if ad in arg else varsayilan
    url, model = deger("--url"), deger("--model")
    if not url or not model:
        print(__doc__)
        return 2
    anahtar = os.getenv("OLC_API_KEY", "")
    r = calistir(lambda s, k: uc_cagri(url, anahtar, model, s, k), model)
    print(json.dumps(r["ozet"], ensure_ascii=False), "\n->", yaz(r))
    return 0


if __name__ == "__main__":
    sys.exit(main())
