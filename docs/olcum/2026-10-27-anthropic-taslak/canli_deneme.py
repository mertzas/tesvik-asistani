"""Anthropic taslak yolunun canlı denemesi (2026-10-27): app/basvuru_taslagi.uret gerçek API ile, YAPAY profil.

Tek çağrı, ~0,05 USD (Opus 5.5). Gerçek kuruluş verisi yok. Çıktı bu klasöre yazılır:
  ornek_<tesvik_id>.md  (taslak) · ornek_<tesvik_id>.json  (token, süre, model, dayanak denetimi)

    python docs/olcum/2026-10-27-anthropic-taslak/canli_deneme.py [tesvik_id]      (varsayılan 34 = TÜBİTAK 1501)
Anahtar .env'den (ANTHROPIC_API_KEY); yazdırılmaz.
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
DIZIN = Path(__file__).resolve().parent

PROFIL = {"sektör": "arge", "bölge": "Ankara", "çalışan sayısı": 12, "yıllık ciro": 14_500_000, "NACE kodu": "62.01",
          "şirket türü": "limited", "hedefler": ["arge"]}
CEVAPLAR = {"proje_adi": "Üretim hattı için akıllı sensör ve arıza tahmin yazılımı",
            "proje_ozeti": "Mevcut CNC hattına titreşim sensörleri ve makine öğrenmesiyle arıza tahmini modülü.",
            "gerekce": {"neden": "Plansız duruşlar yılda yaklaşık 40 saat üretim kaybına yol açıyor."},
            "faaliyetler": ["Sensör entegrasyonu", "Veri toplama ve model eğitimi", "Pilot uygulama"],
            "butce": [{"kalem": "Sensör seti ve edge cihaz", "tutar": 320000},
                      {"kalem": "Yazılım geliştirme personeli (12 ay)", "tutar": 1800000}]}


def main() -> int:
    env = (KOK / ".env").read_text(encoding="utf-8")
    m = re.search(r"^ANTHROPIC_API_KEY=(.+)$", env, re.M)
    if not m:
        print("ANTHROPIC_API_KEY .env'de yok"); return 2
    os.environ["ANTHROPIC_API_KEY"] = m.group(1).strip()
    os.environ["LLM_SAGLAYICI"] = "anthropic"
    from app import basvuru_taslagi, llm_saglayici
    from app.models import SessionLocal, Tesvik
    tid = int(sys.argv[1]) if len(sys.argv) > 1 else 34
    db = SessionLocal()
    try:
        t = db.get(Tesvik, tid)
        assert t is not None, tid
        s = llm_saglayici.saglayici()
        print(f"sağlayıcı={s.kod} model={s.model} kapsam={sorted(s.kapsam)} etkin(taslak)={llm_saglayici.etkin_mi(s, 'taslak')}")
        maddeler = [{"tur": "sart", "metin": x, "isaretli": False} for x in (t.basvuru_sartlari or [])[:4]]
        from app.sablon_taslak import oran_secenekleri
        oranlar = oran_secenekleri(t)
        cevaplar = dict(CEVAPLAR, destek_orani=oranlar[0] if oranlar else None)
        print("oran seçenekleri:", oranlar, "->", cevaplar["destek_orani"])
        ham: dict = {}
        asil = basvuru_taslagi._llm_istek

        def _kaydet(sistem, kullanici):   # dayanak denetimi atsa bile ham yanıt incelemeye kalsın
            metin, kullanim = asil(sistem, kullanici)
            ham.update(metin=metin, kullanim=kullanim)
            (DIZIN / f"ham_{tid}.md").write_text(metin, encoding="utf-8")
            (DIZIN / f"baglam_{tid}.txt").write_text(kullanici, encoding="utf-8")
            return metin, kullanim
        basvuru_taslagi._llm_istek = _kaydet
        t0 = time.perf_counter()
        try:
            metin, kullanim = basvuru_taslagi.uret(t, PROFIL, maddeler, cevaplar=cevaplar)
        except basvuru_taslagi.TaslakHatasi as hata:
            print("TaslakHatasi:", hata, "| ham kaydedildi:", bool(ham))
            neden = hata
            while neden is not None:   # hata zinciri: TaslakHatasi -> LLMHatasi -> SDK/ağ hatası (gövde yok)
                print("  neden:", type(neden).__name__, str(neden)[:160])
                neden = neden.__cause__ or neden.__context__
            print("  süre:", round(time.perf_counter() - t0, 1), "sn")
            if ham:
                print(json.dumps({"giris_token": ham["kullanim"].get("giris"), "cikis_token": ham["kullanim"].get("cikis"),
                                  "model": ham["kullanim"].get("model")}, ensure_ascii=False))
            return 1
        sure = round(time.perf_counter() - t0, 1)
    finally:
        db.close()
    basliklar = re.findall(r"^## .+$", metin, re.M)
    doldurun = len(re.findall(r"\[DOLDURUN", metin))
    ozet = {"tesvik_id": tid, "baslik": t.baslik, "model": kullanim.get("model"), "giris_token": kullanim.get("giris"),
            "cikis_token": kullanim.get("cikis"), "durma": kullanim.get("durma"), "sure_sn": sure,
            "kelime": len(metin.split()), "bolum": basliklar, "doldurun": doldurun,
            "dayanak_sorunu": 0, "tarih": "2026-10-27"}
    (DIZIN / f"ornek_{tid}.md").write_text(metin, encoding="utf-8")
    (DIZIN / f"ornek_{tid}.json").write_text(json.dumps(ozet, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(ozet, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
