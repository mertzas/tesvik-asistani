// index.html sayfasının betiği (CSP: satır içi betik yasak, bkz. app/main.py CSP).
// Tanışma akışı (2026-12-12): karşılama → altı çoktan seçmeli soru → kayıtsız sonuç (POST /api/onizleme) → kayıt/giriş.
// Yanıtlar localStorage'da tutulur ve hesap açılınca profile aktarılır (PUT /api/profil); kullanıcı aynı soruları
// iki kez yanıtlamaz. Mobil uygulamadaki src/tanisma.ts ile aynı alanlar ve aynı uç nokta.
// Sayfanın kendi origin'i kullanılır (sabit "http://localhost:8000" canlıda bütün istekleri kırıyordu).
const API_BASE = window.location.origin + "/api";
const CEVAP_ANAHTARI = "tanisma_cevaplar";

// 422 doğrulama hatalarında detail bir dizidir; düz metne çevir ("[object Object]" görünmesin).
function hataMetni(err, varsayilan) {
    const d = err && err.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return d.map(x => (x && x.msg) ? x.msg.replace(/^Value error, /, "") : JSON.stringify(x)).join(" ");
    return varsayilan;
}

function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ------------------------------------------------------------------ tanışma verisi
const TIK = '<svg class="ikon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';
const SEKTORLER = [
    ["tarim", "Tarım", "Bitkisel üretim, hayvancılık"], ["imalat", "İmalat", "Atölye, fabrika, üretim"],
    ["perakende", "Perakende", "Mağaza, market, satış"], ["e-ticaret", "E-ticaret", "İnternetten satış"],
    ["hizmet", "Hizmet", "Turizm, eğitim, danışmanlık"], ["ihracat", "İhracat", "Yurt dışına satış"],
    ["arge", "Ar-Ge ve yazılım", "Teknoloji, yeni ürün"], ["genel", "Diğer", "Listede yoksa bunu seçin"],
];
const SIRKETLER = [
    ["yok", "Henüz şirket kurmadım", "Şirketsiz başvurulan programlar da var"], ["sahis", "Şahıs işletmesi", "Vergi levhanız kendi adınıza"],
    ["limited", "Limited şirket", ""], ["anonim", "Anonim şirket", ""], ["kooperatif", "Kooperatif", ""],
    ["", "Belirtmek istemiyorum", "Sonra profilden ekleyebilirsiniz"],
];
// Aralıklar KOBİ sınıf sınırlarıyla aynı (app/kobi.py: 10 / 50 / 250 çalışan; 10 milyon / 100 milyon / 1 milyar TL).
// Üçüncü öğe sunucuya giden temsilî değerdir (aralığın içinden); kesin rakam profilde düzeltilir.
const CALISANLAR = [
    ["0", "Henüz çalışanım yok", "", 0], ["1-9", "1–9 kişi", "Mikro işletme ölçeği", 5], ["10-49", "10–49 kişi", "Küçük işletme ölçeği", 25],
    ["50-249", "50–249 kişi", "Orta büyüklükte işletme", 120], ["250+", "250 kişi ve üzeri", "KOBİ sınırının üstü", 300],
    ["", "Belirtmek istemiyorum", "", null],
];
const CIROLAR = [
    ["0", "Henüz gelirim yok", "", 0], ["<1m", "1 milyon TL'ye kadar", "", 500000], ["1-10m", "1–10 milyon TL", "", 5000000],
    ["10-100m", "10–100 milyon TL", "", 50000000], ["100m-1b", "100 milyon–1 milyar TL", "", 500000000],
    ["1b+", "1 milyar TL üzeri", "", 1500000000], ["", "Belirtmek istemiyorum", "", null],
];
const HEDEFLER = [
    ["makine", "Makine ve ekipman almak"], ["yatirim", "Yatırım yapmak"], ["ihracat", "İhracata başlamak ya da büyütmek"],
    ["istihdam", "Personel almak"], ["arge", "Ar-Ge projesi yürütmek"], ["finansman", "Kredi ve kefalet bulmak"], ["dijital", "Dijitalleşmek"],
];
const TARIM_HEDEFLERI = [["sulama", "Sulama sistemi kurmak"], ["hayvan", "Hayvancılık yapmak"], ["organik", "Organik tarım yapmak"]];
const HIZLI_ILLER = ["İstanbul", "Ankara", "İzmir", "Bursa", "Antalya", "Konya", "Gaziantep", "Kocaeli", "Kayseri", "Adana"];
const SORULAR = [
    { alan: "sektor", tur: "tek", baslik: "Hangi alanda çalışıyorsunuz?", ipucu: "Size açık programları belirler.", secenekler: SEKTORLER },
    { alan: "bolge", tur: "il", baslik: "Hangi ildesiniz?", ipucu: "Bazı destekler yalnız belirli illere açıktır." },
    { alan: "sirket_turu", tur: "tek", baslik: "Şirketiniz var mı?", ipucu: "Şirket türü başvuru hakkını değiştirir.", secenekler: SIRKETLER, liste: true },
    { alan: "calisan", tur: "tek", baslik: "Kaç kişi çalışıyor?", ipucu: "İşletme ölçeğinizi belirler. Aralık yeterli.", secenekler: CALISANLAR, liste: true },
    { alan: "ciro", tur: "tek", baslik: "Yıllık cironuz hangi aralıkta?", ipucu: "Aralık yeterli; kesin rakamı sonra profilden girebilirsiniz.", secenekler: CIROLAR, liste: true },
    { alan: "hedefler", tur: "coklu", baslik: "Ne yapmak istiyorsunuz?", ipucu: "Birden fazla seçebilirsiniz." },
];
const DURUM_METNI = {
    acik_cagri: "Başvuru çağrısı açık", yaklasan_cagri: "Çağrı yakında açılacak",
    teyit_edildi: "Aktif program", teyit_edilmedi: "Başvuru durumunu kurumdan teyit edin",
};
const BOS_CEVAP = { sektor: null, bolge: "", sirket_turu: null, calisan: null, ciro: null, hedefler: [] };

function cevapYukle() {
    try {
        const c = JSON.parse(localStorage.getItem(CEVAP_ANAHTARI) || "null");
        return c && typeof c === "object" ? { ...BOS_CEVAP, ...c, hedefler: Array.isArray(c.hedefler) ? c.hedefler : [] } : { ...BOS_CEVAP };
    } catch (e) {
        return { ...BOS_CEVAP };
    }
}
let cevap = cevapYukle();
let adim = 0;
let iller = [];
let sonSonuc = null;
const cevapKaydet = () => { try { localStorage.setItem(CEVAP_ANAHTARI, JSON.stringify(cevap)); } catch (e) { /* özel pencere */ } };
const temsili = (liste, deger) => { const s = liste.find(x => x[0] === deger); return s ? s[3] : null; };
const adi = (liste, deger) => { const s = liste.find(x => x[0] === deger); return s ? s[1] : null; };

/** POST /api/onizleme gövdesi; aynı alanlar kayıt sonrası PUT /api/profil'e de gider. */
function onizlemeIstegi(c) {
    return {
        sektor: c.sektor, bolge: (c.bolge || "").trim() || null, sirket_turu: c.sirket_turu || null,
        calisan_sayisi: temsili(CALISANLAR, c.calisan), yillik_ciro: temsili(CIROLAR, c.ciro), hedefler: c.hedefler,
    };
}

// ------------------------------------------------------------------ görünümler
function gorunum(ad) {
    document.querySelectorAll("main > .gorunum").forEach(g => g.classList.toggle("aktif", g.id === `g-${ad}`));
    document.querySelectorAll(".error, .success").forEach(el => { if (!el.dataset.kalici) el.style.display = "none"; });
    const ust = document.getElementById("ust-dugme");
    const hesap = ad === "giris" || ad === "kayit";
    ust.textContent = hesap ? "Destekleri keşfet" : "Giriş yap";
    ust.dataset.tikla = hesap ? "basla" : "gorunum";
    if (ad === "kayit") {
        document.getElementById("kayit-baslik").textContent = sonSonuc && sonSonuc.toplam ? "Listenizi kaydedin" : "Ücretsiz hesap açın";
        document.getElementById("kayit-alt").hidden = !cevap.sektor;
    }
    window.scrollTo(0, 0);
}

function basla() {
    adim = 0;
    soruCiz();
    gorunum("soru");
}

function gecerliIl() {
    const yazilan = (cevap.bolge || "").trim().toLocaleLowerCase("tr");
    if (!yazilan) return "";
    if (!iller.length) return cevap.bolge.trim();
    return iller.find(x => x.toLocaleLowerCase("tr") === yazilan) || null;
}

function soruCiz() {
    const s = SORULAR[adim];
    document.getElementById("soru-baslik").textContent = s.baslik;
    document.getElementById("soru-ipucu").textContent = s.ipucu;
    const cubuk = document.getElementById("ilerleme-cubuk");
    cubuk.innerHTML = SORULAR.map((_, i) => `<span class="${i <= adim ? "dolu" : ""}"></span>`).join("");
    cubuk.setAttribute("aria-valuenow", String(adim + 1));
    cubuk.setAttribute("aria-label", `Soru ${adim + 1} / ${SORULAR.length}`);
    document.getElementById("ilerleme-sayi").textContent = `${adim + 1} / ${SORULAR.length}`;
    document.getElementById("soru-hata").style.display = "none";
    const govde = document.getElementById("soru-govde");
    const devam = document.getElementById("soru-devam");
    devam.disabled = false;
    devam.innerHTML = "Devam";
    if (s.tur === "tek") {
        const secili = cevap[s.alan];
        govde.innerHTML = `<div class="secenekler${s.liste ? " tek" : ""}" role="group" aria-label="${escapeHtml(s.baslik)}">`
            + s.secenekler.map(([d, ad, alt]) => `<button type="button" class="secenek" data-tikla="sec" data-arg="${escapeHtml(d)}"`
                + ` aria-pressed="${secili === d}">${escapeHtml(ad)}${alt ? `<small>${escapeHtml(alt)}</small>` : ""}</button>`).join("")
            + `</div>`;
        devam.hidden = secili === null;   // tek seçimde dokunmak ilerletir; geri dönülünce "Devam" görünür
    } else if (s.tur === "il") {
        govde.innerHTML = `<label class="etiket" for="il-girdi">İl</label>`
            + `<input class="girdi" id="il-girdi" list="il-liste" autocomplete="off" placeholder="Örneğin Konya" maxlength="100" value="${escapeHtml(cevap.bolge)}">`
            + `<datalist id="il-liste">${iller.map(x => `<option value="${escapeHtml(x)}">`).join("")}</datalist>`
            + `<div class="hizli-iller" style="margin-top:12px">${HIZLI_ILLER.map(x => `<button type="button" data-tikla="ilSec" data-arg="${escapeHtml(x)}"`
                + ` aria-pressed="${cevap.bolge === x}">${escapeHtml(x)}</button>`).join("")}</div>`;
        devam.hidden = false;
        devam.textContent = (cevap.bolge || "").trim() ? "Devam" : "Bu soruyu geç";
        document.getElementById("il-girdi").addEventListener("input", (e) => {
            cevap.bolge = e.target.value;
            devam.textContent = cevap.bolge.trim() ? "Devam" : "Bu soruyu geç";
        });
    } else {
        const liste = cevap.sektor === "tarim" ? [...HEDEFLER, ...TARIM_HEDEFLERI] : HEDEFLER;
        govde.innerHTML = `<div class="secenekler tek" role="group" aria-label="${escapeHtml(s.baslik)}">`
            + liste.map(([d, ad]) => `<button type="button" class="secenek satir" role="checkbox" data-tikla="hedefSec" data-arg="${d}"`
                + ` aria-checked="${cevap.hedefler.includes(d)}"><span>${escapeHtml(ad)}</span>${TIK}</button>`).join("")
            + `</div>`;
        devam.hidden = false;
        devam.textContent = "Desteklerimi göster";
    }
}

function sec(deger) {
    cevap[SORULAR[adim].alan] = deger;
    cevapKaydet();
    ileri();
}

function ilSec(il) {
    cevap.bolge = il;
    cevapKaydet();
    ileri();
}

function hedefSec(deger, el) {
    cevap.hedefler = cevap.hedefler.includes(deger) ? cevap.hedefler.filter(x => x !== deger) : [...cevap.hedefler, deger];
    el.setAttribute("aria-checked", String(cevap.hedefler.includes(deger)));
    cevapKaydet();
}

function soruHatasi(metin) {
    const kutu = document.getElementById("soru-hata");
    kutu.textContent = metin;
    kutu.style.display = "block";
}

function ileri() {
    const s = SORULAR[adim];
    if (s.alan === "sektor" && !cevap.sektor) return soruHatasi("Bir alan seçin.");
    if (s.tur === "il") {
        const il = gecerliIl();
        if (il === null) return soruHatasi("Listeden bir il seçin ya da alanı boş bırakın.");
        cevap.bolge = il;
    }
    if (s.tur === "tek" && cevap[s.alan] === null) cevap[s.alan] = "";
    cevapKaydet();
    if (adim < SORULAR.length - 1) {
        adim += 1;
        soruCiz();
        document.getElementById("soru-baslik").focus();
    } else {
        bitir();
    }
}

function geri() {
    if (adim === 0) return gorunum("karsilama");
    adim -= 1;
    soruCiz();
    document.getElementById("soru-baslik").focus();
}

function kisalt(metin, sinir) {
    const m = String(metin || "").replace(/\s+/g, " ").trim();
    if (m.length <= sinir) return m;
    return m.slice(0, sinir).replace(/\s+\S*$/, "") + "…";
}

function sonucHtml(y) {
    const cipler = [adi(SEKTORLER, cevap.sektor), cevap.bolge, cevap.sirket_turu ? adi(SIRKETLER, cevap.sirket_turu) : null,
        cevap.calisan ? adi(CALISANLAR, cevap.calisan) : null].filter(Boolean)
        .map(x => `<span class="cip">${escapeHtml(x)}</span>`).join("");
    const ust = `<div class="cevap-cipleri">${cipler}<button type="button" class="dugme duz" data-tikla="basla">Değiştir</button></div>`;
    if (!y.kayitlar.length) {
        return ust + `<h2>Bu yanıtlarla açık program bulamadık</h2><p class="alt-metin">Alanı ya da hedefleri değiştirip yeniden deneyin.</p>`
            + `<button type="button" class="dugme genis" data-tikla="basla">Yanıtları değiştir</button>`;
    }
    const kartlar = y.kayitlar.map(k => `<article class="kart sonuc-kart"><span class="kurum">${escapeHtml(k.kurum)}</span>`
        + `<span class="baslik">${escapeHtml(k.baslik)}</span>`
        + (k.tutar ? `<span class="tutar">${escapeHtml(kisalt(k.tutar, 170))}</span>` : "")
        + `<span class="cip${k.durum === "acik_cagri" ? " acik" : k.durum === "teyit_edilmedi" ? " tarih" : ""}" style="align-self:flex-start">${escapeHtml(DURUM_METNI[k.durum] || "")}</span>`
        + (k.neden.length ? `<ul>${k.neden.slice(0, 2).map(n => `<li>${escapeHtml(n)}</li>`).join("")}</ul>` : "")
        + `</article>`).join("");
    return ust + `<h2>${y.toplam} program size açık görünüyor</h2>`
        + `<p class="alt-metin">${y.kayitlar.length === 1 ? "En uygunu aşağıda." : `En uygun ${y.kayitlar.length} tanesi aşağıda.`}</p>`
        + kartlar
        + `<button type="button" class="dugme genis" data-tikla="gorunum" data-arg="kayit">Ücretsiz hesap aç, listeyi kaydet</button>`
        + `<p class="dipnot">Ön eşleşmedir; kabul garantisi değildir. Başvurmadan önce şartları kurumdan teyit edin.</p>`;
}

async function bitir() {
    const devam = document.getElementById("soru-devam");
    devam.disabled = true;
    devam.innerHTML = 'Hesaplanıyor <span class="loading"></span>';
    try {
        const res = await fetch(`${API_BASE}/onizleme`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(onizlemeIstegi(cevap)),
        });
        const veri = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(hataMetni(veri, res.status === 429 ? "Çok fazla deneme yapıldı; biraz sonra tekrar deneyin." : "Sonuç alınamadı."));
        sonSonuc = veri;
        document.getElementById("sonuc-govde").innerHTML = sonucHtml(veri);
        gorunum("sonuc");
    } catch (e) {
        soruHatasi(e.message);
    } finally {
        devam.disabled = false;
        devam.textContent = "Desteklerimi göster";
    }
}

// ------------------------------------------------------------------ giriş / kayıt
function togglePassword(id, el) {
    const field = document.getElementById(id);
    field.type = field.type === "password" ? "text" : "password";
    if (el) el.textContent = field.type === "password" ? "Göster" : "Gizle";
}

function oturumAc(token) {
    // İki anahtar da yazılır: dashboard.html "auth_token", cilek_dashboard.html "token" okuyor.
    localStorage.setItem("auth_token", token);
    localStorage.setItem("token", token);
}

/** Tanışma yanıtlarını profile aktarır (yalnız profil henüz yoksa); hata oturumu engellemez. */
async function profilAktar(token) {
    if (!cevap.sektor) return;
    const baslik = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    try {
        const mevcut = await fetch(`${API_BASE}/profil`, { headers: baslik });
        if (mevcut.status !== 404) return;
        const govde = onizlemeIstegi(cevap);
        await fetch(`${API_BASE}/profil`, { method: "PUT", headers: baslik,
            body: JSON.stringify({ ...govde, hedefler: govde.hedefler.length ? govde.hedefler : null }) });
    } catch (e) {
        /* profil panelden doldurulabilir */
    } finally {
        try { localStorage.removeItem(CEVAP_ANAHTARI); } catch (e) { /* özel pencere */ }
    }
}

async function handleLogin(event) {
    event.preventDefault();
    const email = document.getElementById("login-email").value;
    const password = document.getElementById("login-password").value;
    const btn = document.getElementById("login-btn");
    const errorDiv = document.getElementById("login-error");

    btn.disabled = true;
    btn.innerHTML = 'Giriş yap <span class="loading"></span>';
    try {
        const res = await fetch(`${API_BASE}/auth/login`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }),
        });
        if (!res.ok) {
            errorDiv.textContent = hataMetni(await res.json().catch(() => ({})), "Giriş başarısız");
            errorDiv.style.display = "block";
            return;
        }
        const data = await res.json();
        oturumAc(data.access_token);
        await profilAktar(data.access_token);
        window.location.href = "/dashboard";
    } catch (e) {
        errorDiv.textContent = `Hata: ${e.message}`;
        errorDiv.style.display = "block";
    } finally {
        btn.disabled = false;
        btn.textContent = "Giriş yap";
    }
}

async function handleSignup(event) {
    event.preventDefault();
    const name = document.getElementById("signup-name").value;
    const email = document.getElementById("signup-email").value;
    const company = document.getElementById("signup-company").value;
    const password = document.getElementById("signup-password").value;
    const passwordConfirm = document.getElementById("signup-password-confirm").value;
    const btn = document.getElementById("signup-btn");
    const errorDiv = document.getElementById("signup-error");

    if (password !== passwordConfirm) {
        errorDiv.textContent = "Şifreler eşleşmiyor";
        errorDiv.style.display = "block";
        return;
    }

    btn.disabled = true;
    btn.innerHTML = 'Hesap aç <span class="loading"></span>';
    try {
        const res = await fetch(`${API_BASE}/auth/signup`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ full_name: name, email, company_name: company, password }),
        });
        if (!res.ok) {
            errorDiv.textContent = hataMetni(await res.json().catch(() => ({})), "Kayıt başarısız");
            errorDiv.style.display = "block";
            return;
        }
        const data = await res.json();
        // Doğrulama zorunlu kayıt: 202 + mesaj, belirteç yok. Hesap var/yok aynı yanıt (numaralandırma yok).
        // Tanışma yanıtları localStorage'da kalır; doğrulamadan sonraki ilk girişte profile aktarılır.
        if (res.status === 202 || !data.access_token) {
            const bilgi = document.getElementById("signup-success");
            bilgi.textContent = data.mesaj || "Kaydınızı tamamlamak için e-postanızı kontrol edin.";
            bilgi.style.display = "block";
            errorDiv.style.display = "none";
            event.target.reset();
            return;
        }
        oturumAc(data.access_token);
        await profilAktar(data.access_token);
        window.location.href = "/dashboard";
    } catch (e) {
        errorDiv.textContent = `Hata: ${e.message}`;
        errorDiv.style.display = "block";
    } finally {
        btn.disabled = false;
        btn.textContent = "Hesap aç";
    }
}

// CSP (script-src 'self'): satır içi onclick/onsubmit yasak; öğeler data-tikla / data-gonder ile adlandırılır.
const EYLEMLER = {
    gorunum: (el) => gorunum(el.dataset.arg),
    basla: () => basla(),
    geri: () => geri(),
    ileri: () => ileri(),
    sec: (el) => sec(el.dataset.arg),
    ilSec: (el) => ilSec(el.dataset.arg),
    hedefSec: (el) => hedefSec(el.dataset.arg, el),
    togglePassword: (el) => togglePassword(el.dataset.arg, el),
    handleLogin: (el, e) => handleLogin(e),
    handleSignup: (el, e) => handleSignup(e),
};
function eylemBagla(olay, oznitelik) {
    document.addEventListener(olay, (e) => {
        const el = e.target.closest(`[${oznitelik}]`);
        if (!el) return;
        const islev = EYLEMLER[el.getAttribute(oznitelik)];
        if (!islev) return;
        if (el.tagName === "A") e.preventDefault();
        islev(el, e);
    });
}
eylemBagla("click", "data-tikla");
eylemBagla("submit", "data-gonder");

if (localStorage.getItem("auth_token")) {
    window.location.href = "/dashboard";
} else {
    fetch(`${API_BASE}/iller`).then(r => (r.ok ? r.json() : { iller: [] })).then(v => { iller = v.iller || []; }).catch(() => undefined);
    const parametreler = new URLSearchParams(window.location.search);
    // Panel 401 alınca (parola sıfırlandı / tüm oturumlar kapatıldı / süre doldu) buraya ?oturum=bitti ile döner.
    if (parametreler.get("oturum") === "bitti") {
        gorunum("giris");
        const bilgi = document.getElementById("login-success");
        bilgi.textContent = "Oturumunuz sona erdi. Lütfen yeniden giriş yapın.";
        bilgi.style.display = "block";
    } else if (window.location.hash === "#giris" || window.location.hash === "#kayit") {
        gorunum(window.location.hash.slice(1));
    }
}
