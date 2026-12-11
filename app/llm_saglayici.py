"""Dil modeli sağlayıcı katmanı (2026-10-11; Anthropic yalnız taslak için 2026-10-27'de eklendi).

Danışman yanıtı, yapay zekâ taslağı ve NACE çıkarımı için tek giriş noktası. Veri güvenliği kuralı: danışman yanıtı ve
NACE çıkarımı için kullanıcı ya da işletme verisi HİÇBİR üçüncü taraf yapay zekâ servisine gitmez (Google Gemini/AI
Studio ve OpenAI her amaçta reddedilir; Mert, 2026-10-11: "google open ai studio da kullanma, ikas veri güvenliğine
önem veriyor"). İki sınırlı istisna: app/soru_anlama.py (kuruluş açarsa yalnız MASKELENMİŞ soru metni Groq'a
sınıflandırma için gider; Mert onayı 2026-10-12) ve Anthropic ile BAŞVURU TASLAĞI (Mert, 2026-10-27: "belge
hazırlanmasını şimdilik anthropic api'a bağla"): kuruluş Ayarlar'dan açarsa yalnız "Yapay zekâyla yaz" düğmesinde
program bilgisi, işletme profili ve sihirbaz cevapları Anthropic'e gider; danışman yanıtı yerelde kalır.

Her sağlayıcının KAPSAMI vardır (`Saglayici.kapsam`: danisman | taslak | nace); çağıran `etkin_mi(s, amac)` ile
amacını söyler, kapsam dışı amaçta model yok sayılır. Böylece Anthropic yapılandırılsa bile danışman ve NACE yolu
ona hiç dokunmaz.

    LLM_SAGLAYICI=yerel         (varsayılan) dil modeli yok; yanıtı app/yerel_danisman.py kayıtlardan kuralla üretir
    LLM_SAGLAYICI=ozel_sunucu   kendi altyapımızda çalışan açık ağırlıklı model (Ollama, vLLM, llama.cpp sunucusu;
                                Chat Completions protokolü). LLM_BASE_URL ve LLM_MODEL zorunlu, LLM_API_KEY isteğe bağlı.
                                Kapsam: danisman, taslak, nace.
    LLM_SAGLAYICI=anthropic     Anthropic Claude API (resmî `anthropic` SDK'sı, api.anthropic.com, ABD). Kapsam
                                YALNIZ taslak. Anahtar LLM_API_KEY ya da ANTHROPIC_API_KEY; model LLM_MODEL
                                (varsayılan claude-opus-5-5). Yurt dışı aktarım: kuruluş bazında açık rıza
                                (KULLANIM kaydı "kabul:anthropic"), KVKK metni bölüm 4. Güvenlik reddinde (stop_reason
                                refusal) sunucu tarafı yedek model (fallbacks="default"); yine reddedilirse LLMHatasi.

`ozel_sunucu` yalnız iç ağ adresine bağlanır: LLM_BASE_URL'nin sunucusu loopback/özel IP (10/8, 172.16/12,
192.168/16, 127/8, ::1, fc00::/7) ya da tek etiketli servis adı (Docker ağında `ollama`) olmalıdır; alan adı
(api.openai.com, generativelanguage.googleapis.com …) reddedilir. Her çağrıdan hemen önce ad çözülür ve çözülen
TÜM adresler iç ağda değilse çağrı yapılmaz (DNS ile dışarı yönlendirme engeli). HTTP(S)_PROXY ortam değişkenleri
yok sayılır, yönlendirme izlenmez. Böylece veri sunucumuzun ağından çıkmaz; yurt dışı aktarımı yoktur, KVKK m.9
açık rızası gerekmez (kullanıcı yine de vazgeçebilir). Eski yapılandırma değerleri (gemini, openai_uyumlu,
anthropic) reddedilir ve yerel danışman kullanılır.

Model kuruluş bazında AÇIKÇA açılır (organizations.ai_riza_saglayici == KULLANIM_KAYDI); açılmamış ya da vazgeçmiş
kuruluşun verisi modele hiç verilmez. Kayıt sağlayıcıdan ve sunucu adresinden bağımsızdır: yönetici modeli kapatıp
açsa ya da adresi değiştirse de kullanıcının tercihi korunur (Opus güvenlik incelemesi 2026-10-11).

Modelin yanıtı kullanıcıya gitmeden önce app/dayanak.py ile denetlenir (bağlamda olmayan URL/tutar/oran/tarih
varsa yanıt atılır, yerel danışmana düşülür).

    python -m app.llm_saglayici --self-test
"""
from __future__ import annotations

import ipaddress
import json
import logging
import re
import socket
import sys
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any, Callable
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

ZAMAN_ASIMI_SN = 90.0   # LLM_ZAMAN_ASIMI_SN ile değiştirilebilir (GPU'suz sunucuda 8B model 90 sn'yi aşabilir)
BAGLANTI_ZAMAN_ASIMI_SN = 10.0
YENIDEN_DENEME = 0   # en kötü bekleme ZAMAN_ASIMI_SN; yerel danışman zaten yedek
# Sunucunun bildirdiği giriş token'ı, istemin karakter sayısından beklenenin bu oranının altındaysa istem sunucuda
# kesilmiştir (Ollama varsayılan bağlam penceresi; 2026-10-11 ölçümünde ~9 bin token'lık istemin 2.051'i görüldü ve
# model kayıtları görmeden yanlış hüküm verdi). Türkçe metinde token başına ~3-4 karakter; eşik muhafazakâr.
KARAKTER_PER_TOKEN = 4.5
KESIK_ISTEM_ORANI = 0.6
KULLANIM_KAYDI = "kabul:ozel_sunucu"   # kuruluş kendi sunucumuzdaki modeli açtı
# İç ağ: açık izin listesi (is_private 6to4/Teredo/NAT64/belgeleme aralıklarını da "özel" sayıyor).
IC_AGLAR = tuple(ipaddress.ip_network(a) for a in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "::1/128", "fc00::/7"))
REDDEDILEN_SAGLAYICILAR = ("gemini", "openai_uyumlu", "openai", "google")
OZEL_SUNUCU_AD = "Teşvik Asistanı dil modeli (kendi sunucumuz)"
OZEL_SUNUCU_KURUM = "Teşvik Asistanı (kendi sunucumuz; üçüncü tarafa aktarım yok)"
ANTHROPIC_AD = "Claude (Anthropic)"
ANTHROPIC_KURUM = "Anthropic, PBC"
ANTHROPIC_VARSAYILAN_MODEL = "claude-opus-5-5"
ANTHROPIC_EFFORT = "medium"            # taslak yazımı; Opus 5.5'te varsayılan da medium, açıkça yazıldı
ANTHROPIC_ZAMAN_ASIMI_SN = 180.0       # akışlı istek; 12 bin token'lık taslak + düşünme
YEDEK_MODEL_BETA = "server-side-fallback-2026-07-01"   # güvenlik reddinde Anthropic'in önerdiği modele sunucu tarafı geçiş
# Sağlayıcı kapsamı: hangi amaçta çağrılabilir. Anthropic yalnız taslak (danışman ve NACE yerelde kalır).
KAPSAMLAR = {"ozel_sunucu": frozenset({"danisman", "taslak", "nace"}), "anthropic": frozenset({"taslak"})}


class LLMHatasi(Exception):
    """Model çağrısı yapılamadı ya da boş/kesik yanıt döndü; çağıran yerel danışmana düşer."""


@dataclass(frozen=True)
class Saglayici:
    kod: str            # yerel | ozel_sunucu
    ad: str             # kullanıcıya gösterilen ad
    kurum: str          # veriyi işleyen
    ulke: str
    yurtdisi: bool      # her iki sağlayıcıda da False; alan API uyumluluğu için duruyor
    model: str
    base_url: str
    api_key: str
    kapsam: frozenset = frozenset()   # danisman | taslak | nace

    @property
    def dis_mi(self) -> bool:
        """Kural tabanlı danışman dışında bir dil modeli mi (iç ağda da olsa ayrı bir servis)."""
        return self.kod != "yerel"

    @property
    def ucuncu_taraf(self) -> bool:
        return self.kod == "anthropic"

    def sozluk(self) -> dict:
        return {"saglayici": self.kod, "ad": self.ad, "kurum": self.kurum, "ulke": self.ulke,
                "yurtdisi": self.yurtdisi, "model": self.model if self.dis_mi else None,
                "riza_gerekli": self.yurtdisi, "ucuncu_taraf": self.ucuncu_taraf, "varsayilan_kapali": True,
                "etkin": etkin_mi(self), "kapsam": sorted(self.kapsam)}


YEREL = Saglayici("yerel", "Teşvik Asistanı yerel danışmanı", "Teşvik Asistanı (kendi sunucumuz)", "Türkiye",
                  False, "kural-tabanli", "", "")


def _ortam(ad: str, varsayilan: str = "") -> str:
    import os
    return (os.getenv(ad) or varsayilan).strip()


def saglayici(ortam: Callable[[str, str], str] = _ortam) -> Saglayici:
    """Ortam değişkenlerinden etkin sağlayıcı. Üçüncü taraf ya da tanınmayan değer yerel sayılır (günlüğe yazılır)."""
    kod = ortam("LLM_SAGLAYICI", "yerel").lower()
    if kod == "ozel_sunucu":
        return Saglayici("ozel_sunucu", ortam("LLM_AD", OZEL_SUNUCU_AD), OZEL_SUNUCU_KURUM,
                         ortam("LLM_ULKE", "Türkiye"), False,
                         ortam("LLM_MODEL", ""), ortam("LLM_BASE_URL", ""), ortam("LLM_API_KEY", ""),
                         KAPSAMLAR["ozel_sunucu"])
    if kod == "anthropic":
        return Saglayici("anthropic", ortam("LLM_AD", ANTHROPIC_AD), ANTHROPIC_KURUM, "ABD", True,
                         ortam("LLM_MODEL", ANTHROPIC_VARSAYILAN_MODEL), "",
                         ortam("LLM_API_KEY") or ortam("ANTHROPIC_API_KEY"), KAPSAMLAR["anthropic"])
    if kod in REDDEDILEN_SAGLAYICILAR:
        logger.error("LLM_SAGLAYICI=%r üçüncü taraf bir servis; veri güvenliği kuralı gereği kullanılmaz, yerel "
                     "danışman etkin (kendi sunucunuzdaki model için LLM_SAGLAYICI=ozel_sunucu)", kod)
    elif kod not in ("", "yerel"):
        logger.warning("Tanınmayan LLM_SAGLAYICI=%r; yerel danışman kullanılıyor", kod)
    return YEREL


def _ic_ip_mi(adres: str) -> bool:
    try:
        ip = ipaddress.ip_address(adres.split("%")[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.teredo or ip.sixtofour:
            return False
        if ip.ipv4_mapped:
            ip = ip.ipv4_mapped
    return any(ip.version == ag.version and ip in ag for ag in IC_AGLAR)


def ic_ag_adresi_mi(url: str) -> bool:
    """URL iç ağdaki bir sunucuyu mu gösteriyor (ad çözmeden; çözüm denetimi çağrı anında ayrıca yapılır)."""
    p = urlparse(url or "")
    host = (p.hostname or "").lower()
    if p.scheme not in ("http", "https") or not host or p.username or p.password:
        return False
    if _ic_ip_mi(host):
        return True
    try:
        ipaddress.ip_address(host)
        return False          # genel IP
    except ValueError:
        pass
    # tek etiketli servis adı: ASCII, harfle başlar (sayısal "134744072", "0x7f000001" ve Unicode adlar reddedilir)
    return host == "localhost" or bool(re.fullmatch(r"[a-z][a-z0-9_-]{0,62}", host))


def cozumlenen_adresler(url: str, cozucu: Callable = socket.getaddrinfo) -> list[str]:
    """Sunucu adının çözüldüğü adresler; çözülemezse boş."""
    p = urlparse(url or "")
    try:
        kayitlar = cozucu(p.hostname, p.port or (443 if p.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except (OSError, UnicodeError):
        return []
    return list(dict.fromkeys(k[4][0] for k in kayitlar))


def cozumlenen_adresler_ic_agda_mi(url: str, cozucu: Callable = socket.getaddrinfo) -> bool:
    """Sunucu adının çözüldüğü tüm adresler iç ağda mı (DNS ile dış adrese yönlendirmeyi engeller)."""
    adresler = cozumlenen_adresler(url, cozucu)
    return bool(adresler) and all(_ic_ip_mi(a) for a in adresler)


_UYARILAN: set[str] = set()


def etkin_mi(s: Saglayici | None = None, amac: str | None = None) -> bool:
    """Model çağrılabilir durumda mı: yapılandırma tam, `amac` (danisman | taslak | nace) sağlayıcının kapsamında ve
    kendi sunucumuzdaki modelde adres iç ağda. amac=None yalnız yapılandırmayı sorar (rıza ucu, durum ucu)."""
    s = s or saglayici()
    if not s.dis_mi or not s.model or (amac is not None and amac not in s.kapsam):
        return False
    if s.kod == "anthropic":
        return bool(s.api_key)
    if not s.base_url:
        return False
    if not ic_ag_adresi_mi(s.base_url):
        if s.base_url not in _UYARILAN:      # her istekte değil, bir kez
            _UYARILAN.add(s.base_url)
            logger.error("LLM_BASE_URL (sunucu %r) iç ağ adresi değil; veri dışarı çıkmasın diye model kullanılmıyor",
                         urlparse(s.base_url).hostname)
        return False
    return True


def kullanim_kaydi(s: Saglayici) -> str:
    """Kuruluşun bu sağlayıcıyı açtığını gösteren kayıt ("kabul:<kod>"). Sağlayıcı değişirse eski kayıt açmaz: kendi
    sunucumuz için verilen kabul Anthropic'e (yurt dışı) geçmez, tersi de."""
    return f"kabul:{s.kod}"


def riza_gecerli_mi(org: Any, s: Saglayici | None = None) -> bool:
    """Kuruluş bu sağlayıcıyı açtı mı. Yalnız bu sağlayıcının açık kullanım kaydı geçerlidir; başka sağlayıcının
    kaydı, eski biçimli kayıtlar ("gemini:…", "anthropic:…") ve vazgeçme kayıtları ("ret:…") modeli açmaz."""
    s = s or saglayici()
    return s.dis_mi and getattr(org, "ai_riza_saglayici", None) == kullanim_kaydi(s)


# ------------------------------------------------------------------ HTTP istemcisi (SDK yok)
def _nesne(x: Any) -> Any:
    """JSON yanıtını öznitelikle okunur nesneye çevirir (yanit.choices[0].message.content)."""
    if isinstance(x, dict):
        return SimpleNamespace(**{k: _nesne(v) for k, v in x.items()})
    if isinstance(x, list):
        return [_nesne(v) for v in x]
    return x


class _Tamamlama:
    """Chat Completions uç noktası (POST {base_url}/chat/completions). Ollama, vLLM ve llama.cpp sunucusu bu
    protokolü konuşur; istemci kütüphanesi gerekmez."""

    def __init__(self, s: Saglayici, eszamansiz: bool, cozucu: Callable = socket.getaddrinfo, tasima: Any = None):
        self.s, self.eszamansiz, self.cozucu, self.tasima = s, eszamansiz, cozucu, tasima

    def _hazirla(self, govde: dict) -> tuple[str, dict, dict]:
        """İç ağ denetimi + DNS sabitleme. http'de ad bir kez çözülür ve istek denetlenen IP'ye gider (Host başlığı
        özgün ad); böylece denetim ile bağlantı arasında DNS yanıtı değişse de trafik dışarı çıkamaz. https'te
        sertifika adı gerektiği için sabitleme yapılmaz (denetim yine yapılır; iç ağda http önerilir)."""
        url = self.s.base_url
        adresler = cozumlenen_adresler(url, self.cozucu) if ic_ag_adresi_mi(url) else []
        if not adresler or not all(_ic_ip_mi(a) for a in adresler):
            raise LLMHatasi("model sunucusu iç ağda değil; çağrı yapılmadı")
        if govde.get("stream"):
            raise LLMHatasi("akışlı istek desteklenmiyor")
        basliklar = {"Content-Type": "application/json"}
        if self.s.api_key:
            basliklar["Authorization"] = f"Bearer {self.s.api_key}"
        p = urlparse(url)
        if p.scheme == "http":
            ip = adresler[0]
            hedef = f"[{ip}]" if ":" in ip else ip
            basliklar["Host"] = p.netloc
            url = p._replace(netloc=f"{hedef}:{p.port}" if p.port else hedef).geturl()
        return url.rstrip("/") + "/chat/completions", basliklar, govde

    @staticmethod
    def _coz(yanit) -> Any:
        if yanit.status_code >= 400:
            # gövde günlüğe/hataya yazılmaz (istem içeriği yansıtılmış olabilir; KVKK metni bölüm 8)
            raise LLMHatasi(f"model sunucusu HTTP {yanit.status_code} döndü")
        try:
            return _nesne(yanit.json())
        except (ValueError, json.JSONDecodeError) as e:
            raise LLMHatasi("yanıt JSON değil") from e

    def create(self, **govde):
        import httpx
        zaman = httpx.Timeout(zaman_asimi(), connect=BAGLANTI_ZAMAN_ASIMI_SN)
        ek = {"transport": self.tasima} if self.tasima is not None else {}
        if self.eszamansiz:
            async def _calis():
                import asyncio
                url, basliklar, istek = await asyncio.to_thread(self._hazirla, govde)   # DNS olay döngüsünü kilitlemez
                async with httpx.AsyncClient(timeout=zaman, trust_env=False, follow_redirects=False, **ek) as c:
                    return self._coz(await c.post(url, json=istek, headers=basliklar))
            return _calis()
        url, basliklar, istek = self._hazirla(govde)
        with httpx.Client(timeout=zaman, trust_env=False, follow_redirects=False, **ek) as c:
            return self._coz(c.post(url, json=istek, headers=basliklar))


def zaman_asimi() -> float:
    """Model yanıtı için bekleme sınırı (sn); geçersiz değerde varsayılan."""
    try:
        return max(5.0, float(_ortam("LLM_ZAMAN_ASIMI_SN", str(ZAMAN_ASIMI_SN))))
    except ValueError:
        return ZAMAN_ASIMI_SN


def istemci(s: Saglayici | None = None, eszamansiz: bool = False, cozucu: Callable = socket.getaddrinfo,
            tasima: Any = None):
    """`.chat.completions.create(**istek)` arayüzlü istemci (eşzamansızda create bir coroutine döndürür).
    `tasima`: testlerde httpx.MockTransport (ağ yok)."""
    s = s or saglayici()
    if s.kod == "anthropic":
        raise LLMHatasi("Chat Completions istemcisi yalnız kendi sunucumuzdaki model içindir; Anthropic yolu tamamla()")
    return SimpleNamespace(chat=SimpleNamespace(completions=_Tamamlama(s, eszamansiz, cozucu, tasima)))


def _istemci(s: Saglayici):
    return istemci(s)


def _mesajlar(sistem: str, kullanici: str) -> list[dict]:
    return [{"role": "system", "content": sistem}, {"role": "user", "content": kullanici}]


def tamamla(sistem: str, kullanici: str, max_tokens: int = 8000, s: Saglayici | None = None,
            istemci: Any = None) -> tuple[str, dict]:
    """Tek seferlik yanıt. (metin, kullanım) döner; hata, boş yanıt ya da uzunluk sınırında kesilme LLMHatasi."""
    s = s or saglayici()
    if not etkin_mi(s) and istemci is None:
        raise LLMHatasi("dil modeli yapılandırılmamış")
    if s.kod == "anthropic":
        return _anthropic_tamamla(sistem, kullanici, max_tokens, s, istemci)
    try:
        yanit = (istemci or _istemci(s)).chat.completions.create(
            model=s.model, messages=_mesajlar(sistem, kullanici), max_tokens=max_tokens)
    except LLMHatasi:
        raise
    except Exception as e:  # ağ, zaman aşımı
        logger.warning("%s çağrısı başarısız: %s: %s", s.ad, type(e).__name__, e)
        raise LLMHatasi(f"{type(e).__name__}") from e
    secim = (getattr(yanit, "choices", None) or [None])[0]
    metin = ((getattr(getattr(secim, "message", None), "content", None)) or "").strip()
    durma = getattr(secim, "finish_reason", None)
    kullanim = getattr(yanit, "usage", None)
    bilgi = {"giris": getattr(kullanim, "prompt_tokens", None), "cikis": getattr(kullanim, "completion_tokens", None),
             "durma": durma, "model": s.model}
    if not metin:
        raise LLMHatasi("boş yanıt")
    beklenen = (len(sistem) + len(kullanici)) / KARAKTER_PER_TOKEN
    if bilgi["giris"] is not None and beklenen >= 500 and bilgi["giris"] < beklenen * KESIK_ISTEM_ORANI:
        logger.error("%s istemi kesmiş görünüyor (giriş %s token, beklenen en az ~%d); bağlam penceresini büyütün "
                     "(Ollama: OLLAMA_CONTEXT_LENGTH)", s.ad, bilgi["giris"], beklenen * KESIK_ISTEM_ORANI)
        raise LLMHatasi("istem model sunucusunda kesildi (bağlam penceresi küçük)")
    if durma == "length":
        raise LLMHatasi("yanıt uzunluk sınırında kesildi")
    if durma is None:
        raise LLMHatasi("yanıtın bitiş bilgisi yok (bağlantı yarıda kopmuş olabilir)")
    return metin, bilgi


# ------------------------------------------------------------------ Anthropic (yalnız taslak)
def _anthropic_istemci(s: Saglayici):
    import anthropic
    return anthropic.Anthropic(api_key=s.api_key, timeout=max(zaman_asimi(), ANTHROPIC_ZAMAN_ASIMI_SN), max_retries=1)


def _anthropic_tamamla(sistem: str, kullanici: str, max_tokens: int, s: Saglayici, istemci: Any = None
                       ) -> tuple[str, dict]:
    """Claude Messages API, akışlı (uzun taslakta HTTP zaman aşımına takılmaz), uyarlanabilir düşünme (Opus 5.5'te
    kapatılamaz; derinlik `effort`), güvenlik reddinde sunucu tarafı yedek model. İstek gövdesi ve hata gövdesi
    günlüğe yazılmaz. Testler `istemci` ile sahte `.beta.messages.stream` verir."""
    try:
        with (istemci or _anthropic_istemci(s)).beta.messages.stream(
                model=s.model, max_tokens=max_tokens, system=sistem,
                messages=[{"role": "user", "content": kullanici}],
                output_config={"effort": ANTHROPIC_EFFORT},
                betas=[YEDEK_MODEL_BETA], fallbacks="default") as akis:
            yanit = akis.get_final_message()
    except LLMHatasi:
        raise
    except Exception as e:   # bağlantı, kimlik, kota, zaman aşımı: hepsinde çağıran şablona düşer
        logger.warning("%s çağrısı başarısız: %s", s.ad, type(e).__name__)
        raise LLMHatasi(f"{type(e).__name__}") from e
    durma = getattr(yanit, "stop_reason", None)
    metin = "".join(getattr(b, "text", "") for b in (getattr(yanit, "content", None) or [])
                    if getattr(b, "type", "") == "text").strip()
    kul = getattr(yanit, "usage", None)
    bilgi = {"giris": getattr(kul, "input_tokens", None), "cikis": getattr(kul, "output_tokens", None),
             "durma": durma, "model": getattr(yanit, "model", None) or s.model}
    if durma == "refusal":   # sınıflandırıcı reddi: yedek model de reddetti ya da kategori yedeksiz
        raise LLMHatasi("model isteği güvenlik sınıflandırıcısı nedeniyle yanıtlamadı")
    if durma == "max_tokens":
        raise LLMHatasi("yanıt uzunluk sınırında kesildi")
    if not metin:
        raise LLMHatasi("boş yanıt")
    return metin, bilgi


# ------------------------------------------------------------------ self-test
class _SahteAnthropic:
    """`.beta.messages.stream(**k)` bağlam yöneticisi + get_final_message(); ağ yok."""

    def __init__(self, metin: str = "taslak", durma: str = "end_turn"):
        self.metin, self.durma, self.cagrilar = metin, durma, []
        sahte = self

        class _Akis:
            def __enter__(self_):
                return self_

            def __exit__(self_, *a):
                return False

            def get_final_message(self_):
                return SimpleNamespace(stop_reason=sahte.durma, model="claude-test",
                                       content=[SimpleNamespace(type="thinking", thinking=""),
                                                SimpleNamespace(type="text", text=sahte.metin)],
                                       usage=SimpleNamespace(input_tokens=1500, output_tokens=400))

        def stream(**k):
            sahte.cagrilar.append(k)
            return _Akis()
        self.beta = SimpleNamespace(messages=SimpleNamespace(stream=stream))


class _SahteIstemci:
    """chat.completions.create arayüzü; ağ yok."""

    def __init__(self, metin: str = "yanıt", durma: str = "stop", hata: Exception | None = None):
        self.metin, self.durma, self.hata, self.cagrilar = metin, durma, hata, []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, **k):
        self.cagrilar.append(k)
        if self.hata:
            raise self.hata
        return _nesne({"choices": [{"message": {"content": self.metin}, "finish_reason": self.durma}],
                       "usage": {"prompt_tokens": 10, "completion_tokens": 5}})


def _self_test() -> int:
    def ortam(d):
        return lambda ad, v="": d.get(ad, v)

    def cozucu(adres):
        return lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (adres, 80))]

    yerel = saglayici(ortam({}))
    oz = saglayici(ortam({"LLM_SAGLAYICI": "ozel_sunucu", "LLM_BASE_URL": "http://ollama:11434/v1",
                          "LLM_MODEL": "qwen"}))
    an = saglayici(ortam({"LLM_SAGLAYICI": "anthropic", "ANTHROPIC_API_KEY": "sk-test"}))
    k = [("varsayılan yerel ve dış değil", yerel.kod == "yerel" and not yerel.dis_mi and not etkin_mi(yerel)),
         ("gemini reddedilir", saglayici(ortam({"LLM_SAGLAYICI": "gemini", "LLM_API_KEY": "k"})).kod == "yerel"),
         ("openai_uyumlu reddedilir", saglayici(ortam({"LLM_SAGLAYICI": "openai_uyumlu"})).kod == "yerel"),
         ("anthropic: üçüncü taraf, yurt dışı, rıza gerekli, varsayılan model, ANTHROPIC_API_KEY ile",
          an.kod == "anthropic" and an.ucuncu_taraf and an.yurtdisi and an.sozluk()["riza_gerekli"]
          and an.model == ANTHROPIC_VARSAYILAN_MODEL and an.api_key == "sk-test" and an.ulke == "ABD"),
         ("anthropic kapsamı yalnız taslak", etkin_mi(an, "taslak") and not etkin_mi(an, "danisman")
          and not etkin_mi(an, "nace") and etkin_mi(an) and an.sozluk()["kapsam"] == ["taslak"]),
         ("anahtarsız anthropic etkin değil",
          not etkin_mi(saglayici(ortam({"LLM_SAGLAYICI": "anthropic"})))),
         ("özel sunucu üç kapsamda", all(etkin_mi(oz, a) for a in ("danisman", "taslak", "nace"))
          and not etkin_mi(oz, "baska")),
         ("rıza kaydı sağlayıcıya özel", riza_gecerli_mi(SimpleNamespace(ai_riza_saglayici="kabul:anthropic"), an)
          and not riza_gecerli_mi(SimpleNamespace(ai_riza_saglayici=KULLANIM_KAYDI), an)
          and not riza_gecerli_mi(SimpleNamespace(ai_riza_saglayici="kabul:anthropic"), oz)
          and kullanim_kaydi(oz) == KULLANIM_KAYDI),
         ("özel sunucu etkin, yurt içi, rıza gerekmez", etkin_mi(oz) and not oz.yurtdisi
          and not oz.sozluk()["riza_gerekli"] and not oz.sozluk()["ucuncu_taraf"]),
         ("özel IP ve loopback kabul", all(ic_ag_adresi_mi(u) for u in (
             "http://10.0.0.5:8000/v1", "http://127.0.0.1:11434/v1", "http://[::1]:8000/v1", "http://localhost:8080",
             "http://192.168.1.20/v1", "http://172.20.0.3:8000/v1"))),
         ("alan adı ve genel IP reddedilir", not any(ic_ag_adresi_mi(u) for u in (
             "https://api.openai.com/v1", "https://generativelanguage.googleapis.com/v1beta/openai/",
             "http://8.8.8.8/v1", "http://ollama.example.com/v1", "ftp://10.0.0.5/", "http://u:p@10.0.0.5/",
             "http://0.0.0.0:8000/v1", "http://169.254.169.254/latest"))),
         ("6to4, Teredo, NAT64, belgeleme ve CGNAT reddedilir", not any(ic_ag_adresi_mi(u) for u in (
             "http://[2002:808:808::1]/v1", "http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/v1",
             "http://[64:ff9b:1::808:808]/v1", "http://198.18.0.1/v1", "http://192.0.2.1/v1", "http://100.64.0.1/v1",
             "http://240.0.0.1/v1"))),
         ("sayısal ve Unicode tek etiketli adlar reddedilir", not any(ic_ag_adresi_mi(u) for u in (
             "http://134744072/v1", "http://0x7f000001/v1", "http://ｏｌｌａｍａ/v1"))),
         ("dış adrese çözülen servis adı reddedilir",
          not cozumlenen_adresler_ic_agda_mi("http://ollama:11434/v1", cozucu("93.184.216.34"))
          and cozumlenen_adresler_ic_agda_mi("http://ollama:11434/v1", cozucu("172.18.0.4"))),
         ("genel adresli özel sunucu etkin değil", not etkin_mi(saglayici(ortam({
             "LLM_SAGLAYICI": "ozel_sunucu", "LLM_BASE_URL": "https://api.openai.com/v1", "LLM_MODEL": "x"})))),
         ("model yalnız açıkça açılınca", riza_gecerli_mi(SimpleNamespace(ai_riza_saglayici=KULLANIM_KAYDI), oz)
          and not riza_gecerli_mi(SimpleNamespace(ai_riza_saglayici=None), oz)
          and not riza_gecerli_mi(SimpleNamespace(ai_riza_saglayici="ret:x"), oz)
          and not riza_gecerli_mi(SimpleNamespace(ai_riza_saglayici="gemini:Google LLC:ABD:x"), oz)
          and not riza_gecerli_mi(SimpleNamespace(ai_riza_saglayici=KULLANIM_KAYDI), yerel))]
    ist = _SahteIstemci("merhaba dünya")
    metin, bilgi = tamamla("s", "k", s=oz, istemci=ist)
    k.append(("tamamla metin ve kullanım", metin == "merhaba dünya" and bilgi["giris"] == 10
              and ist.cagrilar[0]["messages"][0]["role"] == "system"))
    try:
        tamamla("s", "k" * 40000, s=oz, istemci=_SahteIstemci("y"))     # sahte istemci 10 giriş token'ı bildirir
        k.append(("sunucuda kesilen istem reddedilir", False))
    except LLMHatasi:
        k.append(("sunucuda kesilen istem reddedilir", True))
    for ad, ist2 in (("kesik yanıt hata", _SahteIstemci("x", durma="length")),
                     ("bitiş bilgisi yok hata", _SahteIstemci("x", durma=None)),
                     ("ağ hatası LLMHatasi", _SahteIstemci(hata=TimeoutError("t")))):
        try:
            tamamla("s", "k", s=oz, istemci=ist2)
            k.append((ad, False))
        except LLMHatasi:
            k.append((ad, True))
    try:
        istemci(oz, cozucu=cozucu("93.184.216.34")).chat.completions.create(model="q", messages=[])
        k.append(("dışa çözülen adrese HTTP isteği gitmez", False))
    except LLMHatasi:
        k.append(("dışa çözülen adrese HTTP isteği gitmez", True))
    import httpx
    gelen = []

    def _sunucu(istek):
        gelen.append(istek)
        return httpx.Response(200, json={"choices": [{"message": {"content": "tamam"}, "finish_reason": "stop"}],
                                         "usage": {"prompt_tokens": 5, "completion_tokens": 1}})
    yanit = istemci(oz, cozucu=cozucu("172.18.0.4"), tasima=httpx.MockTransport(_sunucu)).chat.completions.create(
        model="q", messages=[{"role": "user", "content": "x"}])
    k.append(("http isteği denetlenen IP'ye sabitlenir, Host özgün ad", gelen[0].url.host == "172.18.0.4"
              and gelen[0].headers["host"] == "ollama:11434" and yanit.choices[0].message.content == "tamam"))
    hata_govdesi = istemci(oz, cozucu=cozucu("172.18.0.4"), tasima=httpx.MockTransport(
        lambda r: httpx.Response(500, text="GİZLİ PROFİL")))
    try:
        hata_govdesi.chat.completions.create(model="q", messages=[])
        k.append(("hata gövdesi hataya yazılmaz", False))
    except LLMHatasi as e:
        k.append(("hata gövdesi hataya yazılmaz", "GİZLİ" not in str(e)))
    try:
        tamamla("s", "k", s=yerel)
        k.append(("yerelde model çağrısı yok", False))
    except LLMHatasi:
        k.append(("yerelde model çağrısı yok", True))
    sa = _SahteAnthropic("## 1. İşletme tanıtımı\nmetin")
    metin, bilgi = tamamla("sistem", "kullanıcı", max_tokens=12000, s=an, istemci=sa)
    istek = sa.cagrilar[0]
    k.append(("anthropic: akışlı istek, sistem ayrı, yedek model, effort, yalnız metin blokları",
              metin.startswith("## 1.") and bilgi == {"giris": 1500, "cikis": 400, "durma": "end_turn",
                                                       "model": "claude-test"}
              and istek["system"] == "sistem" and istek["messages"] == [{"role": "user", "content": "kullanıcı"}]
              and istek["fallbacks"] == "default" and YEDEK_MODEL_BETA in istek["betas"]
              and istek["output_config"] == {"effort": ANTHROPIC_EFFORT} and istek["max_tokens"] == 12000
              and "thinking" not in istek))
    for ad, durma in (("anthropic: güvenlik reddi LLMHatasi", "refusal"), ("anthropic: kesik yanıt LLMHatasi", "max_tokens")):
        try:
            tamamla("s", "k", s=an, istemci=_SahteAnthropic("x", durma=durma))
            k.append((ad, False))
        except LLMHatasi:
            k.append((ad, True))
    try:
        istemci(an)
        k.append(("anthropic için Chat Completions istemcisi verilmez", False))
    except LLMHatasi:
        k.append(("anthropic için Chat Completions istemcisi verilmez", True))
    for ad, ok in k:
        print(f"  {'OK ' if ok else 'HATA'} {ad}")
    g = sum(ok for _, ok in k)
    print(f"\nself-test: {g}/{len(k)} geçti")
    return 0 if g == len(k) else 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if "--self-test" in sys.argv:
        sys.exit(_self_test())
    print(saglayici().sozluk())
