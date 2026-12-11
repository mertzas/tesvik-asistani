// dashboard.html sayfasının betiği (CSP: satır içi betik yasak, bkz. app/main.py CSP).
        // Sabit "http://localhost:8000" yaziliydi: farkli bir port/domain'de
        // (canliya cikinca veya farkli portta test ederken) TUM istekler
        // "Failed to fetch" ile kiriliyordu. Sayfanin kendi origin'ini
        // kullanmak her ortamda calisir.
        const API_BASE = window.location.origin + "/api";
        // Diger dashboard sayfalari (login.html/dashboard_pro.html) "token"
        // anahtarina yaziyor - hangi sayfadan giris yapilmis olursa olsun
        // (login yaptiktan sonra bu sayfalar artik her iki anahtara da
        // yaziyor, ama daha ONCE tek anahtara yazilmis eski oturumlar icin
        // de) burada ikisini de kontrol ediyoruz.
        let authToken = localStorage.getItem("auth_token") || localStorage.getItem("token");
        let currentOrg = null;
        // Yanıt servisi (/api/yapay-zeka): varsayılan yerel danışman; kendi sunucumuzda model ya da (yalnız başvuru
        // taslağı için, kuruluş açarsa) Anthropic etkinse adı ve kapsamı (app/llm_saglayici.py).
        let yapayZeka = null;

        // Auth check
        if (!authToken) {
            window.location.href = "/";
        }

        // Oturum iptal edildiyse (parola sıfırlandı, "tüm oturumları kapat" ya da süre doldu) API 401 döner.
        // Panel boş kalmasın: belirteci sil, giriş sayfasına açıklamayla dön. 401 yalnızca geçersiz belirteç
        // içindir (yanlış teyit parolası 403 döner).
        // Yalnızca GÜNCEL belirteçle yapılan istek 401 alırsa çıkılır: "tüm oturumları kapat" sırasında eski
        // belirteçle yolda kalmış bir istek, yeni belirteç alınmış oturumu kapatmasın.
        const _asilFetch = window.fetch.bind(window);
        window.fetch = async (...args) => {
            const kullanilan = authToken;
            const yanit = await _asilFetch(...args);
            const adres = String((args[0] && args[0].url) || args[0]);
            const baslik = (args[1] && args[1].headers && args[1].headers.Authorization) || "";
            if (yanit.status === 401 && adres.includes("/api/")
                    && baslik === `Bearer ${kullanilan}` && kullanilan === authToken) {
                oturumBitti();
            }
            return yanit;
        };
        function oturumBitti() {
            localStorage.removeItem("auth_token");
            localStorage.removeItem("token");
            window.location.href = "/?oturum=bitti";
        }

        // Load dashboard on page load
        document.addEventListener("DOMContentLoaded", async () => {
            await loadOrganization();
            await confirmCheckoutIfReturning();
            loadAnalytics();
            loadPricing();
            loadFinancialProfile();
            loadVeriDurumu();
            setupMenuListeners();
            document.getElementById("tum-oturumlari-kapat").addEventListener("click", tumOturumlariKapat);
            epostaDurumuYukle();
            ozetYukle();
            illeriYukle();
        });

        // E-posta doğrulama uyarısı (giriş doğrulamaya bağlı değil; yalnızca hatırlatır).
        async function epostaDurumuYukle() {
            try {
                const r = await fetch("/api/auth/me", { headers: { Authorization: `Bearer ${authToken}` } });
                if (!r.ok) return;
                const me = await r.json();
                // İKAS kurulumunda e-posta başka hesapta kayıtlıysa yer tutucu adres verilir; doğrulanacak posta kutusu yok.
                if (me.email_dogrulandi || (me.email || "").endsWith("@magaza.ikas.invalid")) return;
                document.getElementById("eposta-uyari").style.display = "block";
                document.getElementById("eposta-dogrulama-gonder").onclick = async () => {
                    const sonuc = document.getElementById("eposta-uyari-sonuc");
                    const g = await fetch("/api/auth/dogrulama-gonder", { method: "POST", headers: { Authorization: `Bearer ${authToken}` } });
                    const v = await g.json().catch(() => ({}));
                    sonuc.textContent = g.ok ? v.mesaj : (typeof v.detail === "string" ? v.detail : "Gönderilemedi");
                };
            } catch (e) { /* uyarı isteğe bağlı */ }
        }

        // Menu navigation
        function setupMenuListeners() {
            document.querySelectorAll(".menu-link").forEach(link => {
                link.addEventListener("click", (e) => {
                    if (link.id === "logout-btn") {
                        e.preventDefault();
                        logout();
                        return;
                    }

                    e.preventDefault();
                    const section = link.dataset.section;
                    showSection(section);

                    // Update active menu item
                    document.querySelectorAll(".menu-link").forEach(l => l.classList.remove("active"));
                    link.classList.add("active");
                });
            });
        }

        function showSection(sectionId) {
            document.querySelectorAll(".section").forEach(s => s.classList.add("hidden"));
            document.getElementById(sectionId).classList.remove("hidden");
            // Bölümler tek sayfada; önceki bölümün kaydırma konumu yeni bölümü ortadan açıyordu.
            window.scrollTo(0, 0);
            // Geçmiş ve Ayarlar sekmeleri boş div'di (denetim 2026-10-07); açılınca doldurulur.
            if (sectionId === "history") loadHistory();
            if (sectionId === "settings") loadSettings();
            if (sectionId === "basvurular") basvurularYukle();
            if (sectionId === "profil") ikasKartiYukle();
            if (sectionId === "ozet") ozetYukle();
            if (sectionId === "destekler" && !eslesmeYuklendi) bulUygunDestekler();
            if (sectionId === "destekler") hazirlikSozu = hazirlikYukle();
        }

        // ---- İKAS mağaza verisi (yalnızca bağlantı kaydı varsa görünür) ----
        const IKAS_DURUM_METNI = {
            bagli: "Bağlı",
            beklemede: "Onay bekleniyor",
            hata: "Hata — yeniden bağlanmanız gerekebilir",
            kaldirildi: "Uygulama İKAS'tan kaldırıldı",
        };
        function trSayi(x, basamak = 0) {
            return Number(x || 0).toLocaleString("tr-TR", { minimumFractionDigits: basamak, maximumFractionDigits: basamak });
        }
        async function ikasKartiYukle() {
            const kart = document.getElementById("ikas-kart");
            try {
                const r = await fetch(`${API_BASE}/ikas/durum`, { headers: { Authorization: `Bearer ${authToken}` } });
                if (!r.ok) return;
                const d = await r.json();
                if (d.baglanti_durumu === "bagli_degil") { kart.style.display = "none"; return; }
                kart.style.display = "block";
                const son = d.son_senkron_zamani ? new Date(d.son_senkron_zamani + (d.son_senkron_zamani.endsWith("Z") ? "" : "Z")).toLocaleString("tr-TR") : "henüz yok";
                document.getElementById("ikas-durum").textContent =
                    `Mağaza: ${d.store_name} · Durum: ${IKAS_DURUM_METNI[d.baglanti_durumu] || d.baglanti_durumu} · Son senkron: ${son}`
                    + (d.son_senkron_hata ? ` · Son hata: ${d.son_senkron_hata}` : "")
                    + (d.mock_mode ? " · (deneme modu: örnek veri)" : "");
                const o = d.ozet || {};
                const kutular = [
                    ["Satış siparişi (12 ay)", trSayi(o.siparis_sayisi)],
                    ["Ciro (TL siparişler)", trSayi(o.yillik_ciro, 2) + " TL"],
                    ["Yurt dışı teslimat", `${trSayi(o.yurt_disi_siparis)} sipariş` + ((o.yurt_disi_ulkeler || []).length ? ` (${o.yurt_disi_ulkeler.join(", ")})` : "")],
                    ["Döviz cinsinden satış", Object.entries(o.doviz_toplamlari || {}).map(([k, t]) => `${trSayi(t, 2)} ${k}`).join(", ") || "yok"],
                ];
                document.getElementById("ikas-ozet").innerHTML = kutular.map(([b, v]) =>
                    `<div class="stat-card"><h3>${escapeHtml(b)}</h3><div style="font-size:18px; font-weight:bold; color:#15211D;">${escapeHtml(v)}</div></div>`).join("");
                document.getElementById("ikas-notlar").innerHTML = (o.notlar || []).map(n => `<li>${escapeHtml(n)}</li>`).join("");
                document.getElementById("ikas-yenile").disabled = d.baglanti_durumu !== "bagli";
            } catch (e) { /* kart isteğe bağlı */ }
        }
        async function ikasYenile() {
            const mesaj = document.getElementById("ikas-mesaj");
            const dugme = document.getElementById("ikas-yenile");
            dugme.disabled = true;
            mesaj.textContent = "Mağaza verileri okunuyor…";
            try {
                const r = await fetch(`${API_BASE}/ikas/senkronize`, { method: "POST", headers: { Authorization: `Bearer ${authToken}` } });
                const v = await r.json().catch(() => ({}));
                mesaj.textContent = r.ok ? "Güncellendi. Profilinizdeki yıllık ciro mağaza verisinden yenilendi."
                                         : (typeof v.detail === "string" ? v.detail : "Yenilenemedi (" + r.status + ")");
                if (r.ok) { await ikasKartiYukle(); loadFinancialProfile(); }
            } catch (e) { mesaj.textContent = "Sunucuya ulaşılamadı."; }
            finally { dugme.disabled = false; }
        }
        // confirm() yerine iki tıklama: İKAS paneli uygulamayı iframe'de açar; sandbox'ta modal pencereler engellenebilir.
        let ikasKesOnay = 0;
        async function ikasBaglantiKes() {
            const mesaj = document.getElementById("ikas-mesaj");
            if (Date.now() - ikasKesOnay > 8000) {
                ikasKesOnay = Date.now();
                mesaj.textContent = "Saklı erişim anahtarları ve sipariş özeti silinecek (profilinizdeki ciro kalır). Onaylamak için 8 saniye içinde tekrar tıklayın.";
                return;
            }
            ikasKesOnay = 0;
            const r = await fetch(`${API_BASE}/ikas/baglanti`, { method: "DELETE", headers: { Authorization: `Bearer ${authToken}` } });
            const v = await r.json().catch(() => ({}));
            document.getElementById("ikas-mesaj").textContent = v.mesaj || v.detail || "";
            if (r.ok) setTimeout(ikasKartiYukle, 2500);
        }

        // ---- Ayarlar: hesap bilgisi, yanıt servisi ve rıza anahtarı, hesap silme ----
        async function yapayZekaYukle() {
            try {
                const r = await fetch(`${API_BASE}/yapay-zeka`, { headers: { "Authorization": `Bearer ${authToken}` } });
                if (r.ok) yapayZeka = await r.json();
            } catch (e) {
                console.error("Yanıt servisi bilgisi alınamadı:", e);
            }
            return yapayZeka;
        }

        // Dış servis yapılandırılmış ve etkin mi (yapay zekâ taslağı ve rıza anahtarı yalnız o zaman görünür).
        function disServisVar() {
            return !!(yapayZeka && yapayZeka.saglayici !== "yerel" && yapayZeka.etkin);
        }

        function disServisAdi() {
            return yapayZeka ? yapayZeka.ad : "";
        }

        async function loadSettings() {
            if (!currentOrg) return;
            document.getElementById("ayar-email").textContent = currentOrg.email || "—";
            document.getElementById("ayar-plan").textContent = (currentOrg.plan || "free").toUpperCase();
            await yapayZekaYukle();
            const aciklama = document.getElementById("ayar-ai-aciklama");
            const kutu = document.getElementById("ayar-riza-kutu");
            const cb = document.getElementById("ayar-riza");
            const kvkk = ' <a href="/kvkk" target="_blank" rel="noopener">Aydınlatma metni</a>';
            soruAnlamaKutusu();
            if (!disServisVar()) {
                const sa = yapayZeka && yapayZeka.soru_anlama;
                aciklama.innerHTML = "Danışman yanıtları Teşvik Asistanı'nın yerel danışmanı tarafından, sunucumuzda yalnız "
                    + "veritabanındaki doğrulanmış kayıtlardan üretilir; "
                    + (sa && sa.etkin && sa.riza
                        ? "profiliniz ve işletme verileriniz hiçbir yapay zekâ servisine aktarılmaz (soru anlama açık: "
                          + "yalnız maskelenmiş soru metni Groq'a gider, aşağıya bakın)."
                        : "verileriniz hiçbir yapay zekâ servisine ya da yurt dışına aktarılmaz.") + kvkk;
                kutu.hidden = true;
                return;
            }
            if (yapayZeka.ucuncu_taraf) {
                aciklama.innerHTML = `Varsayılan olarak kapalıdır. Açarsanız <strong>yalnız</strong> Başvurularım'daki
                    "Yapay zekâyla yaz" düğmesiyle başvuru taslağı üretirken program bilgisi, işletme profiliniz (sektör,
                    bölge, çalışan sayısı, ciro, NACE) ve sihirbaz cevaplarınız ${escapeHtml(yapayZeka.kurum)} şirketine
                    (${escapeHtml(yapayZeka.ulke)}) gönderilir. Danışmana sorduğunuz sorular, profiliniz ve İKAS verileriniz
                    başka hiçbir işlemde dışarı çıkmaz; danışman yanıtları sunucumuzda, kayıtlardan üretilir. Anthropic,
                    API ile gönderilen veriyi model eğitiminde kullanmaz. Taslak, kayıtlarda olmayan bir rakam içermediği
                    denetlendikten sonra gösterilir. Kapalıyken taslak yapay zekâsız şablonla hazırlanır.` + kvkk;
            } else {
                aciklama.innerHTML = `Varsayılan olarak kapalıdır. Açarsanız sorunuz ve işletme profiliniz
                    ${escapeHtml(disServisAdi())} ile işlenir; model bizim işlettiğimiz sunucuda çalışır, verileriniz üçüncü taraf
                    bir yapay zekâ servisine gitmez. Yanıt, kayıtlarda olmayan bir bilgi içermediği denetlendikten sonra gösterilir.
                    Kapalıyken yanıtlar yerel danışmandan gelir.` + kvkk;
            }
            kutu.hidden = false;
            cb.checked = !!yapayZeka.riza_gecerli;
            document.getElementById("ayar-riza-metin").textContent = cb.checked ? "Açık" : "Kapalı";
        }

        async function rizaDegistir(cb) {
            const mesaj = document.getElementById("ayar-riza-mesaj");
            cb.disabled = true;
            try {
                const res = await fetch(`${API_BASE}/organizations/ai-riza`, {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${authToken}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ riza: cb.checked })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(hataMetni(data));
                await yapayZekaYukle();
                cb.checked = !!(yapayZeka && yapayZeka.riza_gecerli);
                document.getElementById("ayar-riza-metin").textContent = cb.checked ? "Açık" : "Kapalı";
                mesaj.innerHTML = `<div class="success">${escapeHtml(data.mesaj || "Kaydedildi.")}</div>`;
            } catch (e) {
                cb.checked = !cb.checked;
                mesaj.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            } finally {
                cb.disabled = false;
            }
        }

        // Soru anlama (Groq): yalnız sunucuda yapılandırılmışsa görünür; varsayılan kapalı (app/soru_anlama.py).
        function soruAnlamaKutusu() {
            const sa = yapayZeka && yapayZeka.soru_anlama;
            const kutu = document.getElementById("ayar-sa-kutu");
            if (!sa || !sa.etkin) { kutu.hidden = true; return; }
            kutu.hidden = false;
            document.getElementById("ayar-sa-aciklama").innerHTML = `Varsayılan olarak kapalıdır. Açarsanız sorunuzun
                <strong>konusunu</strong> (ihracat mı, istihdam mı, makine mi, reklam mı) daha iyi anlamak için soru metni, içindeki
                adlar, rakamlar, e-posta, telefon ve web adresleri çıkarılarak ${escapeHtml(sa.kurum)} şirketine
                (${escapeHtml(sa.ulke)}) gönderilir. Profiliniz, cironuz, İKAS verileriniz ve kimliğiniz gönderilmez. Groq
                yanıtı yazmaz; yanıt yine yerel danışmanda, kayıtlardan üretilir. Groq gönderilen metni model eğitiminde
                kullanmaz; kötüye kullanım denetimi için en çok 30 gün saklayabilir. Ad maskelemesi otomatiktir; sorunuza
                başkasına ait kişisel bilgi yazmayın. İstediğiniz an kapatabilirsiniz.
                <a href="/kvkk#soru-anlama" target="_blank" rel="noopener">Aydınlatma metni</a>`;
            const cb = document.getElementById("ayar-sa");
            cb.checked = !!sa.riza;
            document.getElementById("ayar-sa-metin").textContent = cb.checked ? "Açık" : "Kapalı";
        }

        async function soruAnlamaDegistir(cb) {
            const mesaj = document.getElementById("ayar-sa-mesaj");
            cb.disabled = true;
            try {
                const res = await fetch(`${API_BASE}/organizations/soru-anlama`, {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${authToken}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ riza: cb.checked })
                });
                const data = await res.json();
                if (!res.ok) throw new Error(hataMetni(data));
                await loadSettings();
                mesaj.innerHTML = `<div class="success">${escapeHtml(data.mesaj || "Kaydedildi.")}</div>`;
            } catch (e) {
                cb.checked = !cb.checked;
                mesaj.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            } finally {
                cb.disabled = false;
            }
        }

        async function tumOturumlariKapat() {
            const mesaj = document.getElementById("oturum-mesaj");
            try {
                const res = await fetch(`${API_BASE}/auth/tum-oturumlari-kapat`, {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${authToken}` }
                });
                const data = await res.json();
                if (!res.ok) throw new Error(hataMetni(data));
                authToken = data.access_token;
                localStorage.setItem("auth_token", authToken);
                localStorage.setItem("token", authToken);
                mesaj.innerHTML = '<div class="success">Diğer tüm oturumlar kapatıldı.</div>';
            } catch (e) {
                mesaj.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            }
        }

        async function hesabiSil() {
            const mesaj = document.getElementById("sil-mesaj");
            const parola = document.getElementById("sil-parola").value;
            const onay = document.getElementById("sil-onay").checked;
            if (!parola || !onay) {
                mesaj.innerHTML = '<div class="error">Parolanızı girin ve onay kutusunu işaretleyin.</div>';
                return;
            }
            if (!confirm("Hesabınız ve tüm verileriniz kalıcı olarak silinecek. Devam edilsin mi?")) return;
            try {
                const res = await fetch(`${API_BASE}/organizations/me`, {
                    method: "DELETE",
                    headers: { "Authorization": `Bearer ${authToken}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ password: parola, onay: true })
                });
                const data = await res.json();
                if (!res.ok) {
                    mesaj.innerHTML = `<div class="error">${escapeHtml(hataMetni(data))}</div>`;
                    return;
                }
                localStorage.removeItem("auth_token");
                localStorage.removeItem("token");
                alert(data.message || "Hesabınız silindi.");
                window.location.href = "/";
            } catch (e) {
                mesaj.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            }
        }

        // ---- Geçmiş sorgular ----
        async function loadHistory() {
            const div = document.getElementById("history-content");
            div.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
            try {
                const res = await fetch(`${API_BASE}/queries/history?limit=30`, {
                    headers: { "Authorization": `Bearer ${authToken}` }
                });
                if (!res.ok) {
                    const err = await res.json();
                    div.innerHTML = `<div class="error">${escapeHtml(hataMetni(err))}</div>`;
                    return;
                }
                const liste = await res.json();
                if (!liste.length) {
                    div.innerHTML = `<div class="bos-durum">Henüz sorgunuz yok. <a href="#" data-tikla="bolumeGit" data-arg="search">Arama</a> sekmesinden ilk sorunuzu sorun.</div>`;
                    return;
                }
                div.innerHTML = liste.map(q => `
                    <div class="result-card">
                        <div class="kurum">${new Date(q.created_at).toLocaleString("tr-TR")}</div>
                        <div class="baslik">${escapeHtml(q.question)}</div>
                        <div class="ozet">${(q.results || []).slice(0, 3).map(r => `• ${escapeHtml(r.kurum)} — ${escapeHtml(r.baslik)}`).join("<br>") || "Eşleşen kayıt yok"}</div>
                        <button type="button" class="kucuk-btn" data-tikla="tekrarSor" data-arg="${escapeHtml(q.question)}">Tekrar sor</button>
                    </div>`).join("");
            } catch (e) {
                div.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            }
        }

        function tekrarSor(soru) {
            document.getElementById("search-input").value = soru;
            document.querySelector('[data-section=search]').click();
            performSearch();
        }

        async function loadOrganization() {
            try {
                const res = await fetch(`${API_BASE}/organizations/me`, {
                    headers: { "Authorization": `Bearer ${authToken}` }
                });

                if (!res.ok) throw new Error("Failed to load org");

                currentOrg = await res.json();
                yapayZekaYukle();
                document.getElementById("user-email").textContent = currentOrg.email;
                document.getElementById("plan-badge").textContent = currentOrg.plan.toUpperCase();
            } catch (e) {
                console.error("Error loading organization:", e);
            }
        }

        async function performSearch() {
            const question = document.getElementById("search-input").value.trim();
            if (!question) {
                alert("Lütfen bir soru girin");
                return;
            }

            const resultsDiv = document.getElementById("search-results");
            resultsDiv.innerHTML = '<div class="loading"><div class="spinner"></div></div>';

            try {
                // Akışlı uç nokta: danışman yanıtı parça parça gelir (tam yanıt 35-60 sn;
                // eskiden bu süre boyunca yalnızca spinner görünüyor ve yanıt hiç
                // render edilmiyordu). Olaylar: kayitlar -> parca... -> son | hata.
                const res = await fetch(`${API_BASE}/sor/akis`, {
                    method: "POST",
                    headers: {
                        "Authorization": `Bearer ${authToken}`,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({ question })
                });

                if (!res.ok) {
                    const error = await res.json();
                    resultsDiv.innerHTML = `<div class="error">${escapeHtml(error.detail)}</div>`;
                    return;
                }

                resultsDiv.innerHTML = `
                    <div class="ai-cevap">
                        <div class="ai-baslik"><span>Danışman yanıtı</span><span class="ai-durum" id="ai-durum">hazırlanıyor…</span></div>
                        <div class="ai-metin" id="ai-metin"><div class="loading"><div class="spinner"></div></div></div>
                    </div>
                    <div id="kayit-listesi"></div>`;
                const metinDiv = document.getElementById("ai-metin");
                const durumSpan = document.getElementById("ai-durum");
                let metin = "";
                let hata = null;

                await sseOku(res, (tip, veri) => {
                    if (tip === "kayitlar") {
                        renderKayitlar(veri, document.getElementById("kayit-listesi"));
                    } else if (tip === "parca") {
                        metin += veri.metin;
                        metinDiv.innerHTML = mdToHtml(metin) + '<span class="imlec"></span>';
                        durumSpan.textContent = "yazıyor…";
                    } else if (tip === "hata") {
                        hata = veri.detail;
                    }
                });

                if (hata) {
                    metinDiv.innerHTML = (metin ? mdToHtml(metin) : "") + `<div class="error">${escapeHtml(hata)}</div>`;
                    durumSpan.textContent = "hata";
                } else if (!metin) {
                    metinDiv.innerHTML = '<div class="error">Yanıt alınamadı. Lütfen tekrar deneyin.</div>';
                    durumSpan.textContent = "";
                } else {
                    metinDiv.innerHTML = mdToHtml(metin);
                    durumSpan.textContent = "";
                    oneCikaniIsaretle(metin, document.getElementById("kayit-listesi"));
                }

                // Refresh stats
                await loadAnalytics();
            } catch (e) {
                resultsDiv.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            }
        }

        function renderKayitlar(kayitlar, hedef) {
            if (!kayitlar || !kayitlar.length) {
                hedef.innerHTML = '<div class="bos-durum">Bu soruyla eşleşen kayıt bulunamadı. Kurum adı, sektör veya ihtiyaç ' +
                    '(ör. "makine yatırımı", "ihracat", "istihdam") yazarak tekrar deneyin; profilinizi doldurmak eşleşmeyi iyileştirir.</div>';
                return;
            }
            // Her kayıttan doğrudan kontrol listesi açılır (arayüz simülasyonu 2026-10-12: yanıtta öne çıkan program
            // panelin ilk kartından farklı olabiliyordu; kullanıcı yanıttaki programın listesine ulaşamıyordu).
            hedef.innerHTML = kayitlar.map(r => `
                <div class="result-card" data-kayit-baslik="${escapeHtml(r.baslik)}">
                    <div class="kurum">${escapeHtml(r.kurum)}</div>
                    <div class="baslik">${escapeHtml(r.baslik)}</div>
                    ${r.ozet ? `<div class="ozet">${escapeHtml(r.ozet)}</div>` : ""}
                    <div class="meta">
                        <span>${escapeHtml(r.hedef_kitle || "Genel")}</span>
                        ${r.baslama_tarihi ? `<span>Başlangıç: ${new Date(r.baslama_tarihi).toLocaleDateString('tr-TR')}</span>` : ""}
                        ${r.bitis_tarihi ? `<span>⏰ Bitiş: ${new Date(r.bitis_tarihi).toLocaleDateString('tr-TR')}</span>` : ""}
                    </div>
                    ${r.id != null ? `<button type="button" class="ikincil-btn" data-tikla="kontrolListesiAc" data-arg="${escapeHtml(String(r.id))}" style="margin-top:10px; padding:6px 12px; font-size:12px;">Kontrol listesi</button>` : ""}
                </div>
            `).join("");
        }

        // Yanıtın "Öne çıkan" programını kayıt listesinin başına alır ve işaretler.
        function oneCikaniIsaretle(metin, hedef) {
            const m = metin.match(/Öne çıkan:\s*\*\*([^*]+)\*\*/) || metin.match(/Kısa cevap:\*\*\s*\n-\s*\*\*([^*]+)\*\*/);
            if (!m || !hedef) return;
            const kart = [...hedef.querySelectorAll(".result-card")].find(k => k.dataset.kayitBaslik === m[1].trim());
            if (!kart) return;
            const etiket = document.createElement("div");
            etiket.className = "kurum";
            etiket.style.color = "#8A5200";
            etiket.textContent = "Yanıtta öne çıkan program";
            kart.prepend(etiket);
            hedef.prepend(kart);
        }

        // Sunucudan gelen SSE gövdesini (event:/data: blokları) olay olay okur.
        async function sseOku(res, onEvent) {
            const reader = res.body.getReader();
            const dec = new TextDecoder();
            let buf = "";
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buf += dec.decode(value, { stream: true });
                let idx;
                while ((idx = buf.indexOf("\n\n")) >= 0) {
                    const blok = buf.slice(0, idx);
                    buf = buf.slice(idx + 2);
                    let tip = "message", data = "";
                    for (const satir of blok.split("\n")) {
                        if (satir.startsWith("event:")) tip = satir.slice(6).trim();
                        else if (satir.startsWith("data:")) data += satir.slice(5).trim();
                    }
                    if (data) onEvent(tip, JSON.parse(data));
                }
            }
        }

        function escapeHtml(s) {
            return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
        }

        // Sunucu hata gövdesi: detail düz metin (HTTPException) veya liste (422 doğrulama) olabilir.
        function hataMetni(err) {
            const d = err && err.detail;
            if (typeof d === "string") return d;
            if (Array.isArray(d)) return d.map(x => (x && x.msg) ? x.msg : JSON.stringify(x)).join(" ");
            return "Bilinmeyen hata";
        }

        // href'e yalnızca http(s) bağlantı basılır (javascript:/data: şemaları engellenir).
        function guvenliUrl(u) {
            return /^https?:\/\/[^\s"'<>]+$/i.test(String(u || "")) ? escapeHtml(u) : "";
        }

        // Danışman yanıtı Markdown gelir (başlık, kalın, liste, tablo). Önce HTML kaçışı,
        // sonra sınırlı Markdown -> HTML; harici kütüphane ve ham HTML yok (XSS yüzeyi yok).
        function inlineMd(s) {
            s = escapeHtml(s);
            s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
            s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
            s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1<em>$2</em>");
            s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
            s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
            return s;
        }

        function mdToHtml(md) {
            const lines = md.split("\n");
            let html = "", acik = null, i = 0;
            const kapat = () => { if (acik) { html += `</${acik}>`; acik = null; } };
            const tabloSatiri = l => /^\s*\|.*\|\s*$/.test(l);
            const hucreler = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => inlineMd(c.trim()));
            while (i < lines.length) {
                const line = lines[i];
                const h = line.match(/^(#{1,6})\s+(.*)$/);
                if (h) { kapat(); const n = h[1].length; html += `<h${n}>${inlineMd(h[2])}</h${n}>`; i++; continue; }
                if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { kapat(); html += "<hr>"; i++; continue; }
                if (tabloSatiri(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
                    kapat();
                    let t = "<table><thead><tr>" + hucreler(line).map(c => `<th>${c}</th>`).join("") + "</tr></thead><tbody>";
                    i += 2;
                    while (i < lines.length && tabloSatiri(lines[i])) {
                        t += "<tr>" + hucreler(lines[i]).map(c => `<td>${c}</td>`).join("") + "</tr>";
                        i++;
                    }
                    html += t + "</tbody></table>";
                    continue;
                }
                const bq = line.match(/^\s*>\s?(.*)$/);
                if (bq) { if (acik !== "blockquote") { kapat(); acik = "blockquote"; html += "<blockquote>"; } else { html += "<br>"; } html += inlineMd(bq[1]); i++; continue; }
                const ul = line.match(/^\s*[-*•]\s+(.*)$/);
                if (ul) {
                    if (acik !== "ul") { kapat(); acik = "ul"; html += "<ul>"; }
                    // Görev listesi: "- [x] ..." / "- [ ] ..." (başvuru taslağının belge bölümü)
                    const madde = ul[1].replace(/^\[[xX]\]\s*/, "☑ ").replace(/^\[ \]\s*/, "☐ ");
                    html += `<li>${inlineMd(madde)}</li>`; i++; continue;
                }
                const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
                if (ol) { if (acik !== "ol") { kapat(); acik = "ol"; html += "<ol>"; } html += `<li>${inlineMd(ol[1])}</li>`; i++; continue; }
                if (!line.trim()) { kapat(); i++; continue; }
                if (acik !== "p") { kapat(); acik = "p"; html += "<p>"; } else { html += "<br>"; }
                html += inlineMd(line);
                i++;
            }
            kapat();
            return html;
        }

        async function loadAnalytics() {
            try {
                const res = await fetch(`${API_BASE}/analytics/usage`, {
                    headers: { "Authorization": `Bearer ${authToken}` }
                });

                if (!res.ok) throw new Error("Failed to load analytics");

                const data = await res.json();

                // Update stats cards
                const stats = data.usage_stats;
                document.getElementById("queries-total").textContent = stats.queries_this_month;
                document.getElementById("queries-remaining").textContent =
                    stats.queries_limit ? (stats.queries_limit - stats.queries_this_month) : "∞";
                document.getElementById("active-members").textContent = stats.users_active;

                // Display full analytics
                const analyticsDiv = document.getElementById("analytics-content");
                analyticsDiv.innerHTML = `
                    <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 20px;">
                        <div class="stat-card">
                            <h3>Son 30 Gün Sorgu Sayısı</h3>
                            <div class="value">${stats.queries_this_month}</div>
                            ${stats.queries_limit ? `<p style="color: #4F5D58; margin-top: 10px;">Limit: ${stats.queries_limit}</p>` : "<p style='color: #4F5D58; margin-top: 10px;'>Sınırsız</p>"}
                        </div>
                        <div class="stat-card">
                            <h3>İşlem (soru + taslak, 30 gün)</h3>
                            <div class="value">${stats.api_calls_this_month}</div>
                        </div>
                        <div class="stat-card">
                            <h3>Aktif Üyeler</h3>
                            <div class="value">${stats.users_active}</div>
                        </div>
                        <div class="stat-card">
                            <h3>Kullanılan Depolama</h3>
                            <div class="value">${stats.storage_used_mb.toFixed(2)} MB</div>
                        </div>
                    </div>
                `;
            } catch (e) {
                console.error("Error loading analytics:", e);
            }
        }

        async function loadPricing() {
            const pricingDiv = document.getElementById("pricing-plans");
            pricingDiv.innerHTML = `
                <div class="plan ${currentOrg?.plan === "free" ? "active" : ""}">
                    <h3>Free</h3>
                    <div class="price">₺0<span style="font-size: 14px; color: #4F5D58;">/ay</span></div>
                    <ul>
                        <li>✓ 5 sorgu/ay</li>
                        <li>✓ Temel kurumlar</li>
                        <li>✓ Email desteği</li>
                        <li>✗ API erişimi</li>
                        <li>✗ Webhooks</li>
                    </ul>
                    <button ${currentOrg?.plan === "free" ? "disabled" : ""} data-tikla="downgradeToFree">
                        ${currentOrg?.plan === "free" ? "Mevcut Plan" : "Free'ye Dön"}
                    </button>
                </div>

                <div class="plan ${currentOrg?.plan === "pro" ? "active" : ""}">
                    <h3>Pro</h3>
                    <div class="price">₺299<span style="font-size: 14px; color: #4F5D58;">/ay</span></div>
                    <ul>
                        <li>✓ Kişiselleştirilmiş teşvik eşleştirme</li>
                        <li>✓ Stok/reklam bütçe önerisi</li>
                        <li>✓ Sınırsız sorgu</li>
                        <li>✓ API erişimi</li>
                        <li>✓ Priority support</li>
                    </ul>
                    <button data-tikla="upgradePlan" data-arg="pro">
                        ${currentOrg?.plan === "pro" ? "Mevcut Plan" : "Yükselt"}
                    </button>
                </div>

                <div class="plan ${currentOrg?.plan === "business" ? "active" : ""}">
                    <h3>Business</h3>
                    <div class="price">₺999<span style="font-size: 14px; color: #4F5D58;">/ay</span></div>
                    <ul>
                        <li>✓ Pro'daki her şey</li>
                        <li>✓ 10 takım üyesine kadar</li>
                        <li>✓ Webhooks</li>
                        <li>✓ Dedicated support</li>
                    </ul>
                    <button data-tikla="upgradePlan" data-arg="business">
                        ${currentOrg?.plan === "business" ? "Mevcut Plan" : "Yükselt"}
                    </button>
                </div>
            `;
        }

        async function upgradePlan(plan) {
            if (currentOrg?.plan === plan) return;

            try {
                const res = await fetch(`${API_BASE}/organizations/upgrade`, {
                    method: "POST",
                    headers: {
                        "Authorization": `Bearer ${authToken}`,
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({ plan })
                });

                if (!res.ok) {
                    const err = await res.json();
                    alert(err.detail || "Ödeme sayfası oluşturulamadı");
                    return;
                }

                const data = await res.json();
                window.location.href = data.checkout_url;
            } catch (e) {
                alert(`Hata: ${e.message}`);
            }
        }

        async function confirmCheckoutIfReturning() {
            const params = new URLSearchParams(window.location.search);
            const sessionId = params.get("checkout_session_id");
            if (!sessionId) return;

            try {
                const res = await fetch(`${API_BASE}/organizations/confirm-checkout?session_id=${encodeURIComponent(sessionId)}`, {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${authToken}` }
                });

                window.history.replaceState({}, "", "/dashboard");

                if (res.ok) {
                    await loadOrganization();
                    loadPricing();
                    alert("Ödeme başarılı! Planınız güncellendi.");
                } else {
                    const err = await res.json();
                    alert(`Ödeme doğrulanamadı: ${err.detail}`);
                }
            } catch (e) {
                console.error("Checkout confirmation error:", e);
            }
        }

        async function downgradeToFree() {
            if (!confirm("Free plana dönmek istediğinize emin misiniz? Ödemeli özelliklere erişiminiz sona erecek.")) return;

            try {
                const res = await fetch(`${API_BASE}/organizations/downgrade`, {
                    method: "POST",
                    headers: { "Authorization": `Bearer ${authToken}` }
                });
                if (!res.ok) {
                    const err = await res.json();
                    alert(err.detail || "İşlem başarısız");
                    return;
                }
                await loadOrganization();
                loadPricing();
            } catch (e) {
                alert(`Hata: ${e.message}`);
            }
        }

        function requirePlanUpgradeMessage(container) {
            container.innerHTML = `<div class="error">Bu özellik PRO ve üzeri planlarda kullanılabilir. <a href="#" data-tikla="bolumeGit" data-arg="pricing">Planınızı yükseltin</a>.</div>`;
        }

        // ---- Veri tazeligi ----
        // Kullaniciya gosterilen hal fiyatlari, TUFE ve kar oranlari bir
        // veritabani anlik goruntusu; ne zaman cekildigini gormeden bunlara
        // dayanip karar vermek yaniltici olur.
        const VERI_DURUM_METNI = {
            taze:       { simge: "✓", metin: "Veriler guncel" },
            eskiyor:    { simge: "○", metin: "Bazi veriler eskiyor" },
            bayat:      { simge: "!", metin: "Bazi veriler bayat" },
            veri_yok:   { simge: "!", metin: "Eksik veri kaynagi" },
            bilinmiyor: { simge: "?", metin: "Veri durumu bilinmiyor" },
        };

        function guncellemeMetni(kaynak) {
            if (!kaynak.son_guncelleme) return "hic guncellenmemis";
            const t = new Date(kaynak.son_guncelleme);
            const tarih = t.toLocaleDateString("tr-TR");
            if (kaynak.yas_gun === 0) return `${tarih} (bugun)`;
            return `${tarih} (${kaynak.yas_gun} gun once)`;
        }

        async function loadVeriDurumu() {
            const rozet = document.getElementById("veri-rozet");
            const detay = document.getElementById("veri-detay");
            if (!rozet || !detay) return;

            let veri;
            try {
                // Kimlik dogrulamasiz endpoint - token gerekmiyor.
                const res = await fetch(`${API_BASE}/veri-durumu`);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                veri = await res.json();
            } catch (e) {
                // Sessizce kaybolmasin: kullanici "veri guncel" sanmamali.
                console.warn("Veri durumu alinamadi:", e);
                veri = { genel_durum: "bilinmiyor", kaynaklar: [] };
            }

            const d = veri.genel_durum || "bilinmiyor";
            const etiket = VERI_DURUM_METNI[d] || VERI_DURUM_METNI.bilinmiyor;
            rozet.className = `veri-rozet ${d}`;
            rozet.textContent = `${etiket.simge} ${etiket.metin}`;
            rozet.style.display = "inline-flex";

            const satirlar = (veri.kaynaklar || []).map(k => `
                <tr>
                    <td><span class="nokta ${escapeHtml(k.durum)}"></span>${escapeHtml(k.baslik)}</td>
                    <td>${guncellemeMetni(k)}</td>
                    <td>${(k.kayit_sayisi || 0).toLocaleString("tr-TR")} kayit</td>
                    <td>${k.uyari ? `<span class="uyari-metni">${escapeHtml(k.uyari)}</span>` : "&mdash;"}</td>
                </tr>`).join("");

            detay.innerHTML = satirlar
                ? `<table>
                     <tr><th>Kaynak</th><th>Son guncelleme</th><th>Hacim</th><th>Not</th></tr>
                     ${satirlar}
                   </table>
                   <p style="margin:12px 0 0;color:#4F5D58">
                     Bu tarihler, onerilerin dayandigi verilerin ne zaman cekildigini
                     gosterir. Eski bir kaynak sonuclari tamamen gecersiz kilmaz ama
                     karar verirken bunu hesaba katin.
                   </p>`
                : `<p style="margin:0;color:#B3261E">Veri durumu su an okunamiyor.</p>`;

            rozet.onclick = () => {
                detay.style.display = detay.style.display === "block" ? "none" : "block";
            };
        }

        // ---- Başvuru kontrol listesi (app/basvuru_listesi.py) ----
        // Maddeler kaydın şart/belge/başvuru yeri alanlarından gelir; işaretler sunucuda saklanır.
        // Yazdırma: tarayıcının yazdır penceresi (PDF olarak kaydet dahil); @media print yalnızca listeyi basar.
        // Kontrol listesi dört ayrı bölümdür; her bölümün etkileşimi farklıdır (app/basvuru_listesi.py, 2026-10-10):
        // şartlara Evet/Hayır/Emin değilim, belge ve adımlara "hazır/yapıldı" kutusu, kural ve bilgilere hiçbir şey.
        const KL_BOLUM = {
            sart: ["Başvurabilir miyim?", "Her şart için durumunuzu seçin. “Hayır” dediğiniz bir şart varsa bu programa başvuramazsınız."],
            belge: ["Hazırlanacak belgeler", "Hazır olanları işaretleyin."],
            adim: ["Başvuru adımları", "Sırayla izleyin; yaptıklarınızı işaretleyin."],
            bilgi: ["Bilmeniz gerekenler", "Kurallar ve sınırlar; işaretlenmez."],
        };
        const KL_CEVAP = [["evet", "Evet"], ["hayir", "Hayır"], ["bilmiyorum", "Emin değilim"]];
        let klAcikTesvik = null;

        function klYuzde(d) { return d.toplam ? Math.round(100 * d.tamamlanan / d.toplam) : 0; }

        async function basvurularYukle() {
            const kutu = document.getElementById("basvuru-listeleri");
            const detay = document.getElementById("kontrol-yazdir");
            detay.hidden = true;
            kutu.hidden = false;
            klAcikTesvik = null;
            kutu.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
            try {
                const res = await fetch(`${API_BASE}/basvuru-listesi`, { headers: { "Authorization": `Bearer ${authToken}` } });
                const d = await res.json();
                if (!res.ok) throw new Error(hataMetni(d));
                if (!d.listeler.length) {
                    kutu.innerHTML = `<div class="bos-durum">Henüz kontrol listesi açmadınız. <a href="#" data-tikla="bolumeGit" data-arg="profil">Profil &amp; Öneriler</a> bölümünde destekleri bulup kartlardaki “Kontrol listesi” düğmesini kullanın.</div>`;
                    return;
                }
                kutu.innerHTML = d.listeler.map(l => {
                    const yuzde = klYuzde(l);
                    return `<div class="bl-kart">
                        <div><div class="bl-baslik">${escapeHtml(l.baslik)}</div>
                             <div class="bl-kurum">${escapeHtml(l.kurum)} · ${l.tamamlanan}/${l.toplam} tamam</div>
                             ${l.profil_uyarisi ? `<div class="bl-uyari">⚠ ${escapeHtml(l.profil_uyarisi)}</div>` : ""}</div>
                        <div class="ilerleme" title="%${yuzde}"><span style="width:${yuzde}%"></span></div>
                        <button type="button" class="ikincil-btn" data-tikla="kontrolListesiAc" data-arg="${escapeHtml(String(l.tesvik_id))}">Aç</button>
                    </div>`;
                }).join("");
            } catch (e) {
                kutu.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            }
        }

        async function kontrolListesiAc(tesvikId) {
            bolumeGit("basvurular");
            const detay = document.getElementById("kontrol-yazdir");
            try {
                const yol = `${API_BASE}/basvuru-listesi/${encodeURIComponent(tesvikId)}`;
                let res = await fetch(yol, { headers: { "Authorization": `Bearer ${authToken}` } });
                let d = await res.json();
                if (!res.ok) throw new Error(hataMetni(d));
                if (!d.takipte && d.toplam) {  // kartta açılan liste "Başvurularım"da görünsün
                    res = await fetch(yol, { method: "PUT", body: JSON.stringify({ isaretli: [] }),
                        headers: { "Authorization": `Bearer ${authToken}`, "Content-Type": "application/json" } });
                    if (res.ok) d = await res.json();
                }
                kontrolListesiCiz(d);
            } catch (e) {
                detay.hidden = false;
                detay.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            }
        }

        let klAcikTaslak = null;

        // data-arg: "sablon" (varsayılan; yapay zekâsız, rıza gerekmez) | "yapay_zeka" (dış servis; PRO + açık rıza)
        async function taslakOlustur(el) {
            if (klAcikTesvik === null) return;
            const yontem = el.dataset.arg === "yapay_zeka" ? "yapay_zeka" : "sablon";
            const uyari = yontem === "yapay_zeka" ? " (Yapay zekâ taslağı günlük sınırdan düşer.)" : "";
            if (klAcikTaslak && !confirm(`Mevcut taslağın yerine yenisi oluşturulsun mu?${uyari}`)) return;
            const mesaj = document.getElementById("kl-taslak-mesaj");
            el.disabled = true;
            mesaj.innerHTML = yontem === "yapay_zeka"
                ? '<div class="loading"><div class="spinner"></div></div><div class="bolum-aciklama">Taslak hazırlanıyor, bu 30-60 saniye sürebilir…</div>'
                : '<div class="loading"><div class="spinner"></div></div>';
            try {
                const res = await fetch(`${API_BASE}/basvuru-listesi/${klAcikTesvik}/taslak?yontem=${yontem}`, {
                    method: "POST", headers: { "Authorization": `Bearer ${authToken}` }
                });
                const d = await res.json();
                if (!res.ok) {
                    const ek = res.status === 403 && /rıza/.test(d.detail || "")
                        ? ' <a href="#" data-tikla="bolumeGit" data-arg="settings">Ayarlara git</a>' : "";
                    mesaj.innerHTML = `<div class="error">${escapeHtml(hataMetni(d))}${ek}</div>`;
                    return;
                }
                kontrolListesiCiz(d);
            } catch (e) {
                mesaj.innerHTML = `<div class="error">Hata: ${escapeHtml(e.message)}</div>`;
            } finally {
                el.disabled = false;
            }
        }

        // ---- Taslak sihirbazı (GET /taslak-sorulari, POST /taslak cevaplarla; app/sablon_taslak.py) ----
        let sihirbazTanim = null;

        async function sihirbazAc() {
            const kutu = document.getElementById("kl-sihirbaz");
            try {
                const r = await fetch(`${API_BASE}/basvuru-listesi/${klAcikTesvik}/taslak-sorulari`, { headers: { Authorization: `Bearer ${authToken}` } });
                if (!r.ok) throw new Error(hataMetni(await r.json().catch(() => ({}))));
                sihirbazTanim = await r.json();
                kutu.innerHTML = sihirbazHtml(sihirbazTanim, sihirbazTanim.cevaplar || {});
                kutu.hidden = false;
                sihirbazHesapla();
                kutu.scrollIntoView({ block: "start" });
            } catch (e) {
                document.getElementById("kl-taslak-mesaj").innerHTML = `<div class="error">Sihirbaz açılamadı: ${escapeHtml(e.message)}</div>`;
            }
        }

        function sihirbazFaaliyetSatiri(f = {}) {
            return `<div class="sh-satir sh-faaliyet"><input class="sh-ad" maxlength="200" placeholder="İş adımı" aria-label="İş adımı" value="${escapeHtml(f.ad || "")}">
                <label>Başlangıç <input type="month" class="sh-bas" value="${escapeHtml(f.baslangic || "")}"></label>
                <label>Bitiş <input type="month" class="sh-bit" value="${escapeHtml(f.bitis || "")}"></label></div>`;
        }
        function sihirbazButceSatiri(b = {}) {
            return `<div class="sh-satir sh-butce"><input class="sh-kalem" maxlength="200" list="sh-gider-liste" placeholder="Gider kalemi" aria-label="Gider kalemi" value="${escapeHtml(b.kalem || "")}">
                <input type="number" class="sh-tutar" min="0" step="1000" inputmode="numeric" placeholder="Tutar (TL)" aria-label="Tutar (TL)" value="${b.tutar ? escapeHtml(String(b.tutar)) : ""}" data-degisim="sihirbazHesapla"></div>`;
        }

        function sihirbazHtml(s, c) {
            const g = c.gerekce || {}, ck = c.ciktilar || {};
            const faaliyetler = (c.faaliyetler && c.faaliyetler.length) ? c.faaliyetler : s.faaliyet_onerileri.map(ad => ({ ad }));
            const butce = (c.butce && c.butce.length) ? c.butce : [{}, {}, {}];
            const oran = s.oran_secenekleri.length
                ? `<div class="alan"><label for="sh-oran">Size uygulanacak destek oranı (programın metninden)</label>
                    <select id="sh-oran" data-degisim="sihirbazHesapla"><option value="">Seçiniz</option>${s.oran_secenekleri.map(o =>
                    `<option value="${o}"${c.destek_orani === o ? " selected" : ""}>%${o}</option>`).join("")}</select></div>` : "";
            return `<div class="sihirbaz">
                <h4>1. Proje</h4>
                <div class="alan"><label for="sh-proje">Projenin adı</label><input id="sh-proje" maxlength="200" value="${escapeHtml(c.proje_adi || "")}"></div>
                <div class="alan"><label for="sh-ozet">Bir-iki cümleyle proje</label><textarea id="sh-ozet" rows="2" maxlength="2000">${escapeHtml(c.proje_ozeti || "")}</textarea></div>
                <h4>2. ${s.form ? "Resmi form bölümleri" : "Gerekçe"}</h4>
                ${s.form ? `<p class="bolum-aciklama">Bu sorular <a href="${escapeHtml(s.form.kaynak)}" target="_blank" rel="noopener">${escapeHtml(s.form.ad)}</a> bölümleridir; cevaplarınız taslakta aynı başlıklarla yer alır.</p>` : ""}
                ${s.gerekce.map(q => `<div class="alan"><label for="sh-g-${escapeHtml(q.anahtar)}">${escapeHtml(q.etiket)}</label>
                    <textarea id="sh-g-${escapeHtml(q.anahtar)}" class="sh-gerekce" data-anahtar="${escapeHtml(q.anahtar)}" rows="${s.form ? 3 : 2}" maxlength="2000" placeholder="${escapeHtml(q.ipucu)}">${escapeHtml(g[q.anahtar] || "")}</textarea></div>`).join("")}
                <h4>3. İş adımları ve takvim</h4>
                <div id="sh-faaliyetler">${faaliyetler.map(sihirbazFaaliyetSatiri).join("")}</div>
                <button type="button" class="ikincil-btn" data-tikla="sihirbazSatirEkle" data-arg="faaliyet">+ adım ekle</button>
                <h4>4. Bütçe</h4>
                <datalist id="sh-gider-liste">${s.gider_kalemleri.map(k => `<option value="${escapeHtml(k)}">`).join("")}</datalist>
                <div id="sh-butceler">${butce.map(sihirbazButceSatiri).join("")}</div>
                <button type="button" class="ikincil-btn" data-tikla="sihirbazSatirEkle" data-arg="butce">+ kalem ekle</button>
                ${oran}
                <div id="sh-hesap" class="sh-hesap"></div>
                <h4>5. Beklenen çıktılar</h4>
                ${s.cikti.map(q => `<div class="alan"><label for="sh-c-${escapeHtml(q.anahtar)}">${escapeHtml(q.etiket)}</label>
                    <input id="sh-c-${escapeHtml(q.anahtar)}" class="sh-cikti" data-anahtar="${escapeHtml(q.anahtar)}" maxlength="2000" placeholder="${escapeHtml(q.ipucu)}" value="${escapeHtml(ck[q.anahtar] || "")}"></div>`).join("")}
                <div class="alan"><label for="sh-olcum">Göstergeleri nasıl izleyeceksiniz?</label>
                    <input id="sh-olcum" maxlength="2000" placeholder="Fatura, SGK bildirgesi, gümrük verisi…" value="${escapeHtml(ck.olcum || "")}"></div>
                <div class="sh-eylem"><button type="button" class="birincil-btn" data-tikla="sihirbazGonder">Taslağı oluştur</button>
                    <span class="bolum-aciklama">Boş bıraktığınız yerler taslakta işaretli kalır.</span></div>
            </div>`;
        }

        function sihirbazSatirEkle(el) {
            const faaliyet = el.dataset.arg === "faaliyet";
            document.getElementById(faaliyet ? "sh-faaliyetler" : "sh-butceler").insertAdjacentHTML("beforeend",
                faaliyet ? sihirbazFaaliyetSatiri() : sihirbazButceSatiri());
        }

        function sihirbazHesapla() {
            const kutu = document.getElementById("sh-hesap");
            if (!kutu || !sihirbazTanim) return;
            const toplam = [...document.querySelectorAll("#sh-butceler .sh-tutar")].reduce((a, i) => a + (Number(i.value) || 0), 0);
            const oranEl = document.getElementById("sh-oran");
            const oran = oranEl && oranEl.value ? Number(oranEl.value) : null;
            let metin = `Toplam: <strong>${tl(toplam)}</strong>`;
            if (oran && toplam) {
                const limit = sihirbazTanim.ust_limit;
                const destek = toplam * oran / 100;
                const sinirli = limit && destek > limit;
                metin += ` · Talep edilebilecek destek (tahmini): <strong>${tl(sinirli ? limit : destek)}</strong>` + (sinirli ? ` (üst limit ${tl(limit)})` : "");
            }
            kutu.innerHTML = metin;
        }

        function sihirbazCevaplari() {
            const deger = id => (document.getElementById(id)?.value || "").trim();
            const ozel = sec => Object.fromEntries([...document.querySelectorAll(sec)].filter(x => x.value.trim())
                .map(x => [x.dataset.anahtar, x.value.trim()]));
            const ciktilar = ozel(".sh-cikti");
            if (deger("sh-olcum")) ciktilar.olcum = deger("sh-olcum");
            const oranEl = document.getElementById("sh-oran");
            return {
                proje_adi: deger("sh-proje"), proje_ozeti: deger("sh-ozet"), gerekce: ozel(".sh-gerekce"), ciktilar,
                faaliyetler: [...document.querySelectorAll(".sh-faaliyet")].map(r => ({
                    ad: r.querySelector(".sh-ad").value.trim(), baslangic: r.querySelector(".sh-bas").value || null,
                    bitis: r.querySelector(".sh-bit").value || null })).filter(f => f.ad),
                butce: [...document.querySelectorAll(".sh-butce")].map(r => ({
                    kalem: r.querySelector(".sh-kalem").value.trim(), tutar: Number(r.querySelector(".sh-tutar").value) || 0 }))
                    .filter(b => b.kalem && b.tutar > 0),
                destek_orani: oranEl && oranEl.value ? Number(oranEl.value) : null,
            };
        }

        async function sihirbazGonder(el) {
            const mesaj = document.getElementById("kl-taslak-mesaj");
            el.disabled = true;
            try {
                const r = await fetch(`${API_BASE}/basvuru-listesi/${klAcikTesvik}/taslak?yontem=sablon`, {
                    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
                    body: JSON.stringify({ cevaplar: sihirbazCevaplari() }),
                });
                const d = await r.json();
                if (!r.ok) throw new Error(hataMetni(d));
                kontrolListesiCiz(d);
                document.querySelector(".kl-taslak")?.scrollIntoView({ block: "start" });
            } catch (e) {
                mesaj.innerHTML = `<div class="error">Taslak oluşturulamadı: ${escapeHtml(e.message)}</div>`;
            } finally {
                el.disabled = false;
            }
        }

        async function taslakKopyala() {
            const mesaj = document.getElementById("kl-taslak-mesaj");
            try {
                await navigator.clipboard.writeText(klAcikTaslak || "");
                mesaj.innerHTML = '<div class="success">Taslak metni panoya kopyalandı.</div>';
            } catch (e) {
                mesaj.innerHTML = '<div class="error">Kopyalanamadı; metni seçip elle kopyalayın.</div>';
            }
        }

        // ---- Ana sayfa (GET /api/ozet): sıradaki adım, yaklaşan son başvurular, öne çıkan destekler, devam edenler ----
        async function ozetYukle() {
            const kutu = document.getElementById("ozet-icerik");
            try {
                const r = await fetch(`${API_BASE}/ozet`, { headers: { Authorization: `Bearer ${authToken}` } });
                if (!r.ok) throw new Error(hataMetni(await r.json().catch(() => ({}))));
                kutu.innerHTML = ozetHtml(await r.json());
            } catch (e) {
                kutu.innerHTML = `<div class="error">Özet yüklenemedi: ${escapeHtml(e.message)}</div>`;
            }
        }

        async function ozetEylem(el) {
            const eylem = el.dataset.eylem;
            if (eylem === "liste") {
                bolumeGit("basvurular");
                kontrolListesiAc(el.dataset.arg);
            } else if (eylem === "eihracat" || eylem === "hazirlik") {
                bolumeGit("destekler");
                const hedef = document.getElementById(eylem === "eihracat" ? "eihracat-detay" : "hazirlik-section");
                if (eylem === "eihracat") hedef.open = true;
                // Yol haritası hesaplayıcının üstünde ve sonradan dolar; kaydırma ondan sonra (yoksa hedef aşağı kayar).
                await hazirlikSozu;
                hedef.scrollIntoView({ block: "start" });
            } else {
                bolumeGit(eylem);
            }
        }

        function ozetDugme(metin, eylem, arg, sinif = "ikincil-btn") {
            return `<button type="button" class="${sinif}" data-tikla="ozetEylem" data-eylem="${escapeHtml(eylem)}"`
                + (arg !== undefined ? ` data-arg="${escapeHtml(String(arg))}"` : "") + `>${escapeHtml(metin)}</button>`;
        }

        // Başlangıç rehberi (2026-12-12): tanışmanın paneldeki devamı. Üç adım /api/ozet verisinden okunur (profil var mı,
        // takip edilen program var mı, taslak yazıldı mı); hepsi bitince ya da kullanıcı gizleyince görünmez.
        const REHBER_ANAHTARI = "rehber_gizli";
        function rehberAdimlari(d) {
            const ilk = d.basvurular[0], oneri = d.one_cikanlar[0];
            return [
                { tamam: !!d.profil.var, baslik: "İşletmenizi tanıtın",
                  metin: "Alan, il, şirket türü ve hedefleriniz; uygun destekler buna göre sıralanır.",
                  bitti: "Profiliniz kayıtlı; uygun destekler buna göre sıralandı.",
                  dugme: "Profili doldur", eylem: "profil" },
                { tamam: d.basvurular.length > 0, baslik: "İlk programınızı seçin, şartları işaretleyin",
                  metin: "Her şart için Evet, Hayır ya da Emin değilim deyin. Başvurabilir misiniz, hemen görürsünüz.",
                  bitti: "Bir programın kontrol listesini açtınız.",
                  dugme: oneri ? "Önerilen programı aç" : "Uygun desteklere bak", eylem: oneri ? "liste" : "destekler", arg: oneri ? oneri.id : undefined },
                { tamam: d.basvurular.some(b => b.taslak_var), baslik: "Başvuru taslağınızı hazırlayın",
                  metin: "Sihirbaz sorularını yanıtlayın; taslak ve belge listesi tek Word dosyasında.",
                  bitti: "İlk taslağınız hazır.",
                  dugme: "Taslağa geç", eylem: ilk ? "liste" : "basvurular", arg: ilk ? ilk.tesvik_id : undefined },
            ];
        }
        function rehberHtml(d) {
            let gizli = false;
            try { gizli = localStorage.getItem(REHBER_ANAHTARI) === "1"; } catch (e) { /* özel pencere */ }
            const adimlar = rehberAdimlari(d);
            const biten = adimlar.filter(a => a.tamam).length;
            if (gizli || biten === adimlar.length) return "";
            const siradaki = adimlar.findIndex(a => !a.tamam);
            const kartlar = adimlar.map((a, i) => {
                if (a.tamam) {
                    return `<div class="rehber-adim tamam"><div class="durum"><svg class="ikon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M16 9.5l-5 5-2.5-2.5"/></svg>Tamamlandı</div>`
                        + `<h3>${escapeHtml(a.baslik)}</h3><p>${escapeHtml(a.bitti)}</p></div>`;
                }
                const su = i === siradaki;
                return `<div class="rehber-adim${su ? " siradaki" : ""}"><div class="durum"><span class="no">${i + 1}</span>${su ? "Sıradaki adım" : "Sonra"}</div>`
                    + `<h3>${escapeHtml(a.baslik)}</h3><p>${escapeHtml(a.metin)}</p>`
                    + (su ? `<button type="button" data-tikla="ozetEylem" data-eylem="${escapeHtml(a.eylem)}"`
                        + (a.arg !== undefined ? ` data-arg="${escapeHtml(String(a.arg))}"` : "") + `>${escapeHtml(a.dugme)}</button>` : "")
                    + `</div>`;
            }).join("");
            return `<section class="rehber" aria-label="Başlangıç rehberi"><div class="rehber-ust"><div><h2>Başlangıç rehberi</h2>`
                + `<p>Üç adımda ilk başvurunuza hazır olun. ${biten} / ${adimlar.length} tamam.</p></div>`
                + `<button type="button" class="rehber-gizle" data-tikla="rehberGizle">Rehberi gizle</button></div>`
                + `<div class="rehber-adimlar">${kartlar}</div></section>`;
        }
        function rehberGizle() {
            try { localStorage.setItem(REHBER_ANAHTARI, "1"); } catch (e) { /* özel pencere */ }
            ozetYukle();
        }

        function ozetHtml(d) {
            const a = d.sonraki_adim;
            const adim = `<div class="ozet-adim"><div><div class="etiket">Sıradaki adım</div><div class="metin">${escapeHtml(a.metin)}</div></div>`
                + `<button type="button" data-tikla="ozetEylem" data-eylem="${escapeHtml(a.eylem)}"`
                + (a.tesvik_id ? ` data-arg="${escapeHtml(String(a.tesvik_id))}"` : "") + `>${escapeHtml(a.dugme)}</button></div>`;

            const p = d.profil;
            const eksikler = p.eksikler.slice(0, 3).map(e => `<li><strong>${escapeHtml(e.etiket)}:</strong> ${escapeHtml(e.neden)}</li>`).join("");
            const profilKart = `<div class="ozet-kart"><h3>İşletme profili</h3>`
                + (p.var ? `<div style="font-size:13px; color:#4F5D58;">%${p.tamamlanma} tamamlandı</div><div class="tamamlanma"><span style="width:${p.tamamlanma}%"></span></div>`
                         : `<p class="bos">Profil henüz yok. Altı temel bilgiyle uygun destekleri hemen listeleriz.</p>`)
                + (eksikler ? `<ul class="eksikler">${eksikler}</ul>` : `<p class="bos">Temel bilgiler tamam.</p>`)
                + p.uyarilar.map(u => `<p class="bos" style="color:#8A5200;">⚠ ${escapeHtml(u)}</p>`).join("")
                + `<div style="margin-top:12px;">${ozetDugme(p.var ? "Profili düzenle" : "Profili doldur", "profil")}</div></div>`;

            const yaklasan = d.yaklasan_son_basvurular.length
                ? d.yaklasan_son_basvurular.map(c => `<div class="ozet-satir"><div><div class="ad">${escapeHtml(c.baslik)}</div>`
                    + `<div class="alt">${escapeHtml(c.kurum)} · ${escapeHtml(c.ad)}</div>`
                    + `<span class="cagri-cip${c.durum === "acik" ? " acik" : ""}">${escapeHtml(cagriOzeti(c))}</span></div>`
                    + ozetDugme("Liste", "liste", c.tesvik_id) + `</div>`).join("")
                : `<p class="bos">Size uyan programlarda önümüzdeki 60 günde doğrulanmış bir son başvuru tarihi yok.</p>`;
            const yaklasanKart = `<div class="ozet-kart"><h3>Yaklaşan son başvurular</h3>${yaklasan}</div>`;

            const oneCikan = d.one_cikanlar.length
                ? d.one_cikanlar.map(e => `<div class="ozet-satir"><div><div class="ad">${escapeHtml(e.baslik)}</div>`
                    + `<div class="alt">${escapeHtml(e.kurum)} · Uygunluk %${Math.round(e.skor * 100)}</div>`
                    + (e.cagri ? `<span class="cagri-cip${e.cagri.durum === "acik" ? " acik" : ""}">${escapeHtml(cagriOzeti(e.cagri))}</span>` : "")
                    + `</div>${ozetDugme("Liste", "liste", e.id)}</div>`).join("")
                  + `<div style="margin-top:12px;">${ozetDugme(`Tümünü gör (${d.eslesme_sayisi})`, "destekler", undefined, "birincil-btn")}</div>`
                : `<p class="bos">${p.var ? "Profilinize uyan açık program bulunamadı." : "Profil doldurulunca burada listelenir."}</p>`;
            const oneCikanKart = `<div class="ozet-kart"><h3>Size en uygun destekler</h3>${oneCikan}</div>`;

            const basvuru = d.basvurular.length
                ? d.basvurular.map(b => `<div class="ozet-satir"><div><div class="ad">${escapeHtml(b.baslik)}</div>`
                    + `<div class="alt">${b.tamamlanan}/${b.toplam} madde${b.taslak_var ? " · taslak hazır" : ""}`
                    + (b.cagri ? ` · ${escapeHtml(cagriOzeti(b.cagri))}` : "") + `</div></div>`
                    + ozetDugme("Devam et", "liste", b.tesvik_id) + `</div>`).join("")
                : `<p class="bos">Henüz başvuru hazırlığı yok. Bir desteğin “Kontrol listesi”ni açtığınızda burada takip edilir.</p>`;
            const basvuruKart = `<div class="ozet-kart"><h3>Başvurularım</h3>${basvuru}</div>`;

            const ikas = d.ikas ? `<div class="ozet-kart ozet-tam"><h3>İKAS mağazası</h3><p class="bos">${escapeHtml(d.ikas.magaza || "")}`
                + (d.ikas.siparis != null ? ` · son 12 ay ${d.ikas.siparis} sipariş` : "")
                + (d.ikas.yurt_disi ? ` · ${d.ikas.yurt_disi} yurt dışı teslimat` : "")
                + `</p>${ozetDugme("Mağaza verisini gör", "profil")}</div>` : "";

            const h = d.hazirlik || {};
            const eh = h.eihracat;
            const eihracatKart = eh
                ? `<div class="ozet-kart"><h3>E-ihracat geri ödemesi</h3><div style="font-size:24px; font-weight:bold; color:#1E6B3A;">${tl(eh.simdi_tl + eh.teyitle_tl)}</div>`
                  + `<p class="bos">Ön onay alırsanız 12 ayda tahmini${eh.hazirlikla_tl > 0 ? `; hazırlık adımlarıyla ${tl(eh.hazirlikla_tl)} daha` : ""}.`
                  + (eh.aylik_bekleme_tl > 0 ? ` Her ay bekleme ≈ ${tl(eh.aylik_bekleme_tl)}.` : "") + `</p>${ozetDugme("Hesabı aç", "eihracat")}</div>`
                : h.eihracat_ilgili
                  ? `<div class="ozet-kart"><h3>E-ihracat geri ödemesi</h3><p class="bos">Yurt dışı pazaryeri reklamı, fulfillment ve komisyon giderlerinin %50'si (hedef ülkelerde reklam ve fulfillment'ta %70'e kadar) ön onaydan sonra geri ödenebilir. Giderlerinizi girin, ne kadar alabileceğinizi görün.</p>${ozetDugme("Hesapla", "eihracat", undefined, "birincil-btn")}</div>`
                  : "";
            const hazirlikKart = h.ilk_adim
                ? `<div class="ozet-kart"><h3>Uygunluk için ilk adım</h3><div class="ad" style="font-weight:bold;">${escapeHtml(h.ilk_adim.baslik)}</div>`
                  + `<p class="bos">${h.ilk_adim.kod === "sirket" ? `${h.ilk_adim.program_sayisi} program daha açılır.` : `${h.ilk_adim.program_sayisi} uygun programınızda gerekli.`}`
                  + (h.acik_adim_sayisi > 1 ? ` Toplam ${h.acik_adim_sayisi} hazırlık adımı.` : "") + `</p>${ozetDugme("Yol haritası", "hazirlik")}</div>`
                : "";

            const onizleme = d.onizleme && d.eslesme_sayisi > 3
                ? `<div class="onizleme-notu ozet-tam">FREE planda ilk 3 destek ayrıntılı görünür; ${d.eslesme_sayisi} eşleşmenin tamamı için ${ozetDugme("planlara bakın", "pricing")}</div>` : "";
            return rehberHtml(d) + adim + `<div class="ozet-grid">${oneCikanKart}${yaklasanKart}${eihracatKart}${hazirlikKart}${basvuruKart}${profilKart}${ikas}${onizleme}</div>`;
        }

        // ---- Hazırlık yol haritası ve e-ihracat hesaplayıcı (GET/PUT /api/hazirlik, app/hazirlik.py) ----
        const tl = (n) => `₺${Number(n || 0).toLocaleString("tr-TR", { maximumFractionDigits: 0 })}`;
        const EH_KALEMLER = ["pazaryeri_reklam", "siparis_karsilama", "pazaryeri_komisyon", "cevrim_ici_magaza", "site_tanitim"];
        const DURUM_ETIKETI = { uygun: "Ön onayla alınabilir", hazirlik: "Hazırlık gerekli", teyit: "Bilgi teyidi gerekli", kapali: "Kapsam dışı" };
        let hazirlikVerisi = null;
        let hazirlikSozu = Promise.resolve();

        async function hazirlikYukle() {
            try {
                const r = await fetch(`${API_BASE}/hazirlik`, { headers: { Authorization: `Bearer ${authToken}` } });
                if (!r.ok) throw new Error(hataMetni(await r.json().catch(() => ({}))));
                hazirlikCiz(await r.json());
            } catch (e) {
                document.getElementById("hazirlik-adimlar").innerHTML = `<div class="error">Hazırlık adımları yüklenemedi: ${escapeHtml(e.message)}</div>`;
                document.getElementById("hazirlik-section").style.display = "block";
            }
        }

        function hazirlikCiz(d) {
            hazirlikVerisi = d;
            const adimlar = d.yol_haritasi.adimlar;
            const bolum = document.getElementById("hazirlik-section");
            bolum.style.display = adimlar.length ? "block" : "none";
            document.getElementById("hazirlik-adimlar").innerHTML = adimlar.map(hazirlikAdimHtml).join("");
            eihracatFormDoldur(d.hazirlik || {});
            document.getElementById("eihracat-sonuc").innerHTML = d.eihracat ? eihracatSonucHtml(d.eihracat) : "";
        }

        function hazirlikAdimHtml(a) {
            const liste = a.acar || a.gerekli || [];
            const sayi = a.kod === "sirket" ? `${a.program_sayisi} program daha açılır` : `${a.program_sayisi} programda gerekli`;
            const programlar = `<details><summary>Programları göster</summary><ul>${liste.slice(0, 12).map(p =>
                `<li>${escapeHtml(p.baslik)} <span style="color:#4F5D58;">(${escapeHtml(p.kurum)})</span></li>`).join("")}`
                + (liste.length > 12 ? `<li>… ve ${liste.length - 12} program daha</li>` : "") + `</ul></details>`;
            const eylem = a.kod === "sirket"
                ? `<button type="button" class="ikincil-btn" data-tikla="bolumeGit" data-arg="profil">Şirket türünü güncelle</button>`
                : `<label class="tamamla"><input type="checkbox" data-degisim="hazirlikIsaretle" data-arg="${escapeHtml(a.kod)}"${a.tamam ? " checked" : ""}> Tamamladım</label>`;
            return `<div class="hz-adim${a.tamam ? " tamam" : ""}"><div class="govde"><div class="ad">${a.tamam ? "✓ " : ""}${escapeHtml(a.baslik)} <span class="hz-sayi">${sayi}</span></div>`
                + `<div class="alt">${escapeHtml(a.nasil)}</div>`
                + (a.uyari ? `<div class="alt" style="color:#8A5200; font-weight:600;">⚠ ${escapeHtml(a.uyari)}</div>` : "")
                + `${programlar}</div>${eylem}</div>`;
        }

        async function hazirlikKaydet(govde) {
            const r = await fetch(`${API_BASE}/hazirlik`, {
                method: "PUT",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${authToken}` },
                body: JSON.stringify(govde),
            });
            if (!r.ok) throw new Error(hataMetni(await r.json().catch(() => ({}))));
            hazirlikCiz(await r.json());
        }

        async function hazirlikIsaretle(el) {
            el.disabled = true;
            try {
                await hazirlikKaydet({ durumlar: { [el.dataset.arg]: el.checked } });
            } catch (e) {
                el.checked = !el.checked;
                alert("Kaydedilemedi: " + e.message);
            } finally {
                el.disabled = false;
            }
        }

        function secimDegeri(id) {
            const v = document.getElementById(id).value;
            return v === "" ? null : v === "true";
        }
        function sayiDegeri(id, bolen = 1) {
            const v = document.getElementById(id).value;
            return v === "" ? null : Number(v) / bolen;
        }

        function eihracatFormDoldur(h) {
            const e = h.eihracat || {};
            const dur = h.durumlar || {};
            for (const k of EH_KALEMLER) document.getElementById(`eh-${k}`).value = e.giderler?.[k] ?? "";
            document.getElementById("eh-satis").value = e.yurt_disi_satis_tl ?? "";
            document.getElementById("eh-hedef").value = e.hedef_ulke_payi != null && e.giderler ? Math.round(e.hedef_ulke_payi * 100) : "";
            document.getElementById("eh-turk").value = e.turk_urun_payi != null && e.giderler ? Math.round(e.turk_urun_payi * 100) : "";
            document.getElementById("eh-ihracat").value = e.onceki_yil_ihracat_usd ?? "";
            const sec = (v) => v === true ? "true" : v === false ? "false" : "";
            document.getElementById("eh-birlik").value = sec(dur.birlik_uyeligi);
            document.getElementById("eh-madrid").value = sec(dur.madrid_marka);
            document.getElementById("eh-statu").value = sec(e.perakende_statusu);
        }

        async function eihracatHesapla(el) {
            const giderler = {};
            for (const k of EH_KALEMLER) {
                const v = sayiDegeri(`eh-${k}`);
                if (v) giderler[k] = v;
            }
            const sonuc = document.getElementById("eihracat-sonuc");
            if (!Object.keys(giderler).length) {
                sonuc.innerHTML = `<div class="error">En az bir gider kalemi girin.</div>`;
                return;
            }
            el.disabled = true;
            try {
                await hazirlikKaydet({
                    durumlar: { birlik_uyeligi: secimDegeri("eh-birlik"), madrid_marka: secimDegeri("eh-madrid") },
                    eihracat: {
                        giderler,
                        yurt_disi_satis_tl: sayiDegeri("eh-satis"),
                        hedef_ulke_payi: sayiDegeri("eh-hedef", 100) ?? 0,
                        turk_urun_payi: sayiDegeri("eh-turk", 100) ?? 1,
                        onceki_yil_ihracat_usd: sayiDegeri("eh-ihracat"),
                        perakende_statusu: secimDegeri("eh-statu"),
                    },
                });
                sonuc.scrollIntoView({ behavior: "smooth", block: "start" });
            } catch (e) {
                sonuc.innerHTML = `<div class="error">Hesaplanamadı: ${escapeHtml(e.message)}</div>`;
            } finally {
                el.disabled = false;
            }
        }

        function eihracatSonucHtml(s) {
            const satirlar = s.kalemler.map(k => `<tr><td>${escapeHtml(k.etiket)} <span style="color:#4F5D58;">(m.${k.madde})</span>`
                + `<div class="rozet-dar"><span class="durum-rozet ${k.durum}">${DURUM_ETIKETI[k.durum]}</span></div>`
                + (k.engeller.length ? `<div style="color:#8A5200; margin-top:3px;">${k.engeller.map(escapeHtml).join("<br>")}</div>` : "")
                + (k.notlar.length ? `<div style="color:#4F5D58; margin-top:3px;">${k.notlar.map(escapeHtml).join("<br>")}</div>` : "")
                + `</td><td class="sayi gizle-dar">${tl(k.yillik_gider_tl)}</td><td class="sayi gizle-dar">%${Math.round(k.oran * 100)}</td>`
                + `<td class="sayi">${tl(k.tahmini_destek_tl)}</td><td class="gizle-dar"><span class="durum-rozet ${k.durum}">${DURUM_ETIKETI[k.durum]}</span></td></tr>`).join("");
            // "Şimdi" kutusu her zaman; diğerleri yalnız tutar varsa (sıfır kutu dar ekranda yer kaplıyordu).
            return `<div class="eh-toplam">`
                + `<div><div class="deger">${tl(s.simdi_tl)}</div><div class="etiket">Ön onayla 12 ayda alınabilir</div></div>`
                + (s.hazirlikla_tl > 0 ? `<div><div class="deger" style="color:#8A5200;">${tl(s.hazirlikla_tl)}</div><div class="etiket">Hazırlık adımlarından sonra</div></div>` : "")
                + (s.teyitle_tl > 0 ? `<div><div class="deger" style="color:#0A4638;">${tl(s.teyitle_tl)}</div><div class="etiket">Bilgiler teyit edilince</div></div>` : "") + `</div>`
                + (s.aylik_bekleme_tl > 0 ? `<p style="font-size:14px; color:#15211D;">Ön onay başvurusu her ay geciktiğinde yaklaşık <strong>${tl(s.aylik_bekleme_tl)}</strong> destek kaybedilir (ön onaydan önceki harcama desteklenmez).</p>` : "")
                + `<table class="eh-tablo"><thead><tr><th>Kalem</th><th class="sayi gizle-dar">Gider</th><th class="sayi gizle-dar">Oran</th><th class="sayi">Tahmini destek</th><th class="gizle-dar">Durum</th></tr></thead><tbody>${satirlar}</tbody></table>`
                + `<ul class="eh-notlar">${s.notlar.map(n => `<li>${escapeHtml(n)}</li>`).join("")}<li>Kaynak: <a href="${guvenliUrl(s.kaynak)}" target="_blank" rel="noopener">5986 sayılı Karar</a>, E-İhracat Genelgesi 13.04.2026, 2026 üst limit tablosu.</li></ul>`;
        }

        async function illeriYukle() {
            try {
                const r = await fetch(`${API_BASE}/iller`);
                if (!r.ok) return;
                const { iller } = await r.json();
                document.getElementById("il-liste").innerHTML = iller.map(il => `<option value="${escapeHtml(il)}">`).join("");
            } catch (e) { /* liste isteğe bağlı: serbest yazım yine çalışır */ }
        }

        // Dönemsel başvuru çağrıları (app/cagrilar.py); yalnız resmi duyurudan doğrulanmış tarihler.
        function cagriTarihi(iso) {
            if (!iso) return "";
            const [y, a, g] = iso.split("-").map(Number);
            return new Date(y, a - 1, g).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
        }
        function cagriOzeti(c) {
            const kalan = c.kalan_gun === 0 ? "bugün" : c.kalan_gun + " gün";
            // Ön kayıt tarihi varsa firmanın son günü odur (TÜBİTAK: ön kayıt kapanıştan birkaç gün önce).
            if (c.durum === "acik" && c.on_kayit_son) return `Ön kayıt son gün ${cagriTarihi(c.on_kayit_son)} (${kalan}) · kapanış ${cagriTarihi(c.kapanis)}`;
            if (c.durum === "acik") return c.kapanis ? `Son başvuru ${cagriTarihi(c.kapanis)} (${kalan})`
                                                    : "Başvuruya açık (son tarih duyurulmadı)";
            if (c.durum === "on_kayit_kapandi") return `Ön kayıt ${cagriTarihi(c.on_kayit_son)} tarihinde kapandı; yalnız ön kaydı yapılanlar ${cagriTarihi(c.kapanis)} tarihine kadar tamamlayabilir`;
            if (c.durum === "yaklasan") return `${cagriTarihi(c.acilis)} tarihinde açılıyor (${c.kalan_gun} gün)`;
            if (c.durum === "kapandi") return `Kapandı (${cagriTarihi(c.kapanis)})`;
            return "Başvuru tarihi duyurulmadı";
        }
        function cagrilarHtml(cagrilar) {
            if (!cagrilar.length) return `<div class="kl-cagri">Başvuru dönemi: doğrulanmış tarih kaydımız yok; kurumun resmi sayfasından kontrol edin.</div>`;
            return `<div class="kl-cagri"><strong>Başvuru dönemleri</strong><ul>${cagrilar.map(c => {
                const url = guvenliUrl(c.kaynak_url);
                return `<li${c.durum === "acik" ? ' class="acik"' : ""}>${escapeHtml(c.ad)}: ${escapeHtml(cagriOzeti(c))}`
                    + (c.notlar ? ` · ${escapeHtml(c.notlar)}` : "")
                    + (url ? ` · <a href="${url}" target="_blank" rel="noopener noreferrer">resmi duyuru</a>` : "")  // guvenliUrl kaçışlı döner
                    + `</li>`;
            }).join("")}</ul></div>`;
        }

        function kontrolListesiCiz(d) {
            klAcikTesvik = d.tesvik.id;
            klAcikTaslak = d.taslak || null;
            const detay = document.getElementById("kontrol-yazdir");
            document.getElementById("basvuru-listeleri").hidden = true;
            detay.hidden = false;
            const kaynak = guvenliUrl(d.tesvik.kaynak_url);
            const gruplar = klBolumlerHtml(d);
            detay.innerHTML = `
                <div class="yazdirma-baslik">Teşvik Asistanı — Başvuru kontrol listesi · ${new Date().toLocaleDateString("tr-TR")}</div>
                <div class="kl-ust">
                    <div><h3>${escapeHtml(d.tesvik.baslik)}</h3>
                         <div class="bl-kurum">${escapeHtml(d.tesvik.kurum)} · hazırlık <span id="kl-sayac">${d.tamamlanan}/${d.toplam}</span>
                            ${kaynak ? ` · <a href="${kaynak}" target="_blank" rel="noopener">resmi sayfa</a>` : ""}</div></div>
                    <div class="kl-eylemler yazdirma-gizle">
                        <button type="button" class="birincil-btn" data-tikla="kontrolListesiWord" data-arg="${escapeHtml(String(d.tesvik.id))}">Word (.docx) indir</button>
                        <button type="button" class="ikincil-btn" data-tikla="kontrolListesiYazdir">Yazdır / PDF</button>
                        <button type="button" class="ikincil-btn" data-tikla="basvurularYukle">Tüm listeler</button>
                        <button type="button" class="ikincil-btn" data-tikla="kontrolListesiKaldir" data-arg="${escapeHtml(String(d.tesvik.id))}">Listeyi kaldır</button>
                    </div>
                </div>
                <div class="ilerleme"><span id="kl-cubuk" style="width:${klYuzde(d)}%"></span></div>
                ${d.profil_uyarisi ? `<div class="bl-uyari kl-profil-uyarisi">⚠ ${escapeHtml(d.profil_uyarisi)}</div>` : ""}
                ${cagrilarHtml(d.cagrilar || [])}
                ${d.uyari ? `<div class="onizleme-notu">${escapeHtml(d.uyari)}</div>` : gruplar}
                <div class="kl-taslak">
                    <h4>Başvuru metni taslağı${d.taslak_kapsami && d.taslak_kapsami.resmi_form ? ` — ${escapeHtml(d.taslak_kapsami.resmi_form)}` : ""}</h4>
                    ${klKapsamHtml(d.taslak_kapsami)}
                    ${d.taslak_kapsami && !d.taslak_kapsami.gerekli && !d.taslak ? `<details class="yazdirma-gizle kl-yine-de"><summary>Yine de bir metin taslağı hazırlamak istiyorum</summary>` : ""}
                    ${d.taslak ? `
                        <div class="kl-taslak-metin">${mdToHtml(d.taslak)}</div>
                        <div class="kl-taslak-alt yazdirma-gizle">Oluşturma: ${escapeHtml(new Date(d.taslak_tarihi).toLocaleString("tr-TR"))} ·
                            <button type="button" class="ikincil-btn" data-tikla="taslakKopyala">Metni kopyala</button>
                            <button type="button" class="ikincil-btn" data-tikla="sihirbazAc">Sihirbazda düzenle</button>
                            ${disServisVar() ? `<button type="button" class="ikincil-btn" data-tikla="taslakOlustur" data-arg="yapay_zeka">Yapay zekâyla yaz</button>` : ""}</div>`
                    : `<p class="yazdirma-gizle">Birkaç soruyu yanıtlayın (proje, gerekçe, iş adımları, bütçe); yanıtlarınız ve
                            profilinizle kurumun formuna aktarabileceğiniz bir taslak hazırlanır, bütçe toplamı ve talep edilebilecek
                            destek hesaplanır. Rakam uydurulmaz; bilgileriniz hiçbir dış servise gönderilmez.</p>
                        <button type="button" class="birincil-btn yazdirma-gizle" data-tikla="sihirbazAc">Taslak sihirbazını aç</button>
                        ${disServisVar() ? `<p class="bolum-aciklama yazdirma-gizle" style="margin-top:10px;">Daha akıcı metin isterseniz:
                            <button type="button" class="ikincil-btn" data-tikla="taslakOlustur" data-arg="yapay_zeka">Yapay zekâyla yaz</button>
                            (${escapeHtml(disServisAdi())}; PRO plan gerekir; günde en çok 5).</p>` : ""}`}
                    ${d.taslak_kapsami && !d.taslak_kapsami.gerekli && !d.taslak ? `</details>` : ""}
                    <div id="kl-sihirbaz" class="yazdirma-gizle" hidden></div>
                    <div id="kl-taslak-mesaj" class="yazdirma-gizle"></div>
                </div>
                <div class="kl-not">Liste, kaydımızdaki şart ve belge bilgisinden üretilir; kesin ve güncel koşullar için
                    ${kaynak ? `<a href="${kaynak}" target="_blank" rel="noopener">resmi kaynağı</a>` : "kurumun resmi sayfasını"} kontrol edin.
                    ${d.tesvik.aktif_mi === false ? " Bu programın başvuru dönemi şu an kapalı." : ""}</div>
                <div id="kl-mesaj" class="yazdirma-gizle"></div>`;
        }

        // Maddenin kaynağı: resmî sayfadan birebir alıntı (açılır) ya da "kurumdan teyit edin" (kaynakta bulunamadı).
        function klKaynakHtml(x) {
            const url = guvenliUrl(x.kaynak_url);
            if (x.dogrulandi === false)
                return ` <span class="kl-teyit" title="Bu madde kurumun resmi sayfasında bulunamadı; uygulama esaslarından ya da kurumdan teyit edin.">kurumdan teyit edin</span>`;
            if (!x.alinti) return "";
            return ` <details class="kl-kaynak"><summary>kaynak</summary><q>${escapeHtml(x.alinti)}</q>${url
                ? ` <a href="${url}" target="_blank" rel="noopener">resmi sayfa</a>` : ""}</details>`;
        }

        function klUygunlukOzeti(u) {
            if (!u || !u.toplam) return "";
            const cevapsiz = u.toplam - u.evet - u.hayir - u.bilmiyorum;
            const parca = [`${u.evet} evet`, u.hayir ? `<strong>${u.hayir} hayır</strong>` : "", u.bilmiyorum ? `${u.bilmiyorum} emin değil` : "",
                           cevapsiz ? `${cevapsiz} cevaplanmadı` : ""].filter(Boolean).join(" · ");
            return `<div class="kl-uygunluk-ozet${u.hayir ? " hayir" : ""}">${u.hayir
                ? "Sağlamadığınızı belirttiğiniz şart var: bu programa bu haliyle başvuramazsınız."
                : (cevapsiz || u.bilmiyorum ? "Şartlar:" : "Şartların hepsini sağladığınızı belirttiniz.")} ${parca}</div>`;
        }

        function klBolumlerHtml(d) {
            const tur = x => (x.tur === "basvuru" ? "adim" : x.tur === "kural" ? "bilgi" : x.tur);
            return Object.keys(KL_BOLUM).map(b => {
                const m = d.maddeler.filter(x => tur(x) === b);
                if (!m.length) return "";
                const [baslik, aciklama] = KL_BOLUM[b];
                let govde;
                if (b === "sart") {
                    govde = `<div id="kl-uygunluk">${klUygunlukOzeti(d.uygunluk)}</div>` + m.map(x => `
                        <div class="kl-sart${x.cevap ? " c-" + x.cevap : ""}">
                            <div class="kl-sart-metin">${escapeHtml(x.metin)}${klKaynakHtml(x)}</div>
                            <div class="kl-secim yazdirma-gizle" role="radiogroup" aria-label="Bu şartı sağlıyor musunuz?">${KL_CEVAP.map(([d_, e]) => `
                                <label><input type="radio" name="kls-${escapeHtml(x.anahtar)}" value="${d_}" data-degisim="klKaydet"
                                    data-arg="${escapeHtml(x.anahtar)}"${x.cevap === d_ ? " checked" : ""}><span>${e}</span></label>`).join("")}</div>
                            <div class="kl-sart-yazdir">${x.cevap ? KL_CEVAP.find(c => c[0] === x.cevap)[1] : "cevaplanmadı"}</div>
                        </div>`).join("");
                } else if (b === "bilgi") {
                    govde = m.map(x => `<div class="kl-kural">${x.tur === "kural" ? "⚠ " : "• "}${escapeHtml(x.metin)}${klKaynakHtml(x)}</div>`).join("");
                } else {
                    const etiket = b === "belge" ? "hazır" : "yapıldı";
                    govde = `<${b === "adim" ? "ol" : "ul"} class="kl-isler">` + m.map(x => `
                        <li><label class="kl-madde${x.isaretli ? " tamam" : ""}">
                            <input type="checkbox" data-degisim="klKaydet" data-arg="${escapeHtml(x.anahtar)}"${x.isaretli ? " checked" : ""}
                                aria-label="${etiket}">
                            <span>${escapeHtml(x.metin)}</span></label>${klKaynakHtml(x)}</li>`).join("") + `</${b === "adim" ? "ol" : "ul"}>`;
                }
                return `<div class="kl-grup kl-bolum-${b}"><h4>${baslik}</h4><p class="kl-grup-aciklama">${aciklama}</p>${govde}</div>`;
            }).join("");
        }

        // Taslak neye hazırlanıyor (app/sablon_taslak.taslak_kapsami): ne için, nereye girilir, ne değildir.
        function klKapsamHtml(k) {
            if (!k) return "";
            const form = guvenliUrl(k.form_kaynak);
            if (!k.gerekli)
                return `<div class="kl-kapsam gereksiz"><strong>Bu programda başvuru metni yazılmaz.</strong> ${escapeHtml(k.aciklama || "")}</div>`;
            return `<div class="kl-kapsam">
                <div><strong>Ne için:</strong> ${escapeHtml(k.ne_icin)}${form ? ` (<a href="${form}" target="_blank" rel="noopener">resmi form</a>)` : ""}</div>
                ${k.nereye ? `<div><strong>Nereye girilir:</strong> ${escapeHtml(k.nereye)}</div>` : ""}
                <div><strong>Ne değildir:</strong> ${escapeHtml(k.ne_degil)}</div>
                ${k.aciklama ? `<div class="kl-kapsam-not">${escapeHtml(k.aciklama)}</div>` : ""}</div>`;
        }

        // Belge/adım kutuları ve şart cevapları tek PUT ile kaydedilir (tam liste; işaret kaldırma = listeden çıkarma).
        async function klKaydet(el) {
            if (klAcikTesvik === null) return;
            const kok = document.getElementById("kontrol-yazdir");
            const isaretli = [...kok.querySelectorAll('input[type="checkbox"][data-degisim="klKaydet"]')].filter(k => k.checked).map(k => k.dataset.arg);
            const uygunluk = Object.fromEntries([...kok.querySelectorAll('input[type="radio"][data-degisim="klKaydet"]:checked')]
                .map(r => [r.dataset.arg, r.value]));
            if (el.type === "checkbox") el.closest(".kl-madde").classList.toggle("tamam", el.checked);
            else el.closest(".kl-sart").className = `kl-sart c-${el.value}`;
            const mesaj = document.getElementById("kl-mesaj");
            try {
                const res = await fetch(`${API_BASE}/basvuru-listesi/${klAcikTesvik}`, {
                    method: "PUT", body: JSON.stringify({ isaretli, uygunluk }),
                    headers: { "Authorization": `Bearer ${authToken}`, "Content-Type": "application/json" }
                });
                const d = await res.json();
                if (!res.ok) {
                    mesaj.innerHTML = `<div class="error">${escapeHtml(hataMetni(d))}</div>`;
                    if (res.status === 400) kontrolListesiAc(klAcikTesvik);  // kayıt güncellenmiş: listeyi yenile
                    return;
                }
                mesaj.innerHTML = "";
                document.getElementById("kl-sayac").textContent = `${d.tamamlanan}/${d.toplam}`;
                document.getElementById("kl-cubuk").style.width = `${klYuzde(d)}%`;
                const ozet = document.getElementById("kl-uygunluk");
                if (ozet) ozet.innerHTML = klUygunlukOzeti(d.uygunluk);
            } catch (e) {
                if (el.type === "checkbox") {
                    el.checked = !el.checked;
                    el.closest(".kl-madde").classList.toggle("tamam", el.checked);
                }
                mesaj.innerHTML = `<div class="error">Kaydedilemedi: ${escapeHtml(e.message)}</div>`;
            }
        }

        // Kontrol listesi + başvuru dönemleri + taslak tek Word dosyası (GET /api/basvuru-listesi/{id}/docx).
        async function kontrolListesiWord(dugme) {
            const id = dugme.dataset.arg;
            const eski = dugme.textContent;
            dugme.disabled = true;
            dugme.textContent = "Hazırlanıyor…";
            try {
                const r = await fetch(`${API_BASE}/basvuru-listesi/${encodeURIComponent(id)}/docx`,
                                      { headers: { Authorization: `Bearer ${authToken}` } });
                if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `HTTP ${r.status}`);
                const ad = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "");
                const url = URL.createObjectURL(await r.blob());
                const a = document.createElement("a");
                a.href = url;
                a.download = ad ? ad[1] : "basvuru.docx";
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
            } catch (e) {
                alert("Word dosyası indirilemedi: " + e.message);
            } finally {
                dugme.disabled = false;
                dugme.textContent = eski;
            }
        }

        function kontrolListesiYazdir() {
            // Listeyi body'nin doğrudan çocuğu olan bir alana kopyala; @media print yalnızca onu gösterir.
            let alan = document.getElementById("yazdir-alani");
            if (!alan) {
                alan = document.createElement("div");
                alan.id = "yazdir-alani";
                document.body.appendChild(alan);
            }
            const kaynak = document.getElementById("kontrol-yazdir");
            // Kullanıcının işaretleri "checked" özelliğinde durur, özniteliğe yansımaz: kopyada görünsün diye eşitle.
            kaynak.querySelectorAll("input[type=checkbox]").forEach(k => k.toggleAttribute("checked", k.checked));
            alan.innerHTML = kaynak.innerHTML;
            document.body.classList.add("kl-yazdiriliyor");
            const temizle = () => {
                document.body.classList.remove("kl-yazdiriliyor");
                alan.innerHTML = "";
                window.removeEventListener("afterprint", temizle);
            };
            window.addEventListener("afterprint", temizle);
            window.print();
        }

        async function kontrolListesiKaldir(tesvikId) {
            if (!confirm("Bu kontrol listesi ve işaretleriniz kaldırılsın mı?")) return;
            await fetch(`${API_BASE}/basvuru-listesi/${encodeURIComponent(tesvikId)}`, {
                method: "DELETE", headers: { "Authorization": `Bearer ${authToken}` }
            });
            basvurularYukle();
        }

        // ---- Kayıt sonrası karşılama rehberi ----
        // Profil yoksa (GET /api/profil 404) gösterilir; kullanıcı kapatırsa bu tarayıcıda bir daha açılmaz.
        // Depolama erişimi engellenmiş olabilir (gizli pencere vb.): her okuma/yazma try/catch içinde.
        async function loadFinancialProfile() {
            try {
                const res = await fetch(`${API_BASE}/profil`, {
                    headers: { "Authorization": `Bearer ${authToken}` }
                });
                if (!res.ok) return;
                const p = await res.json();
                document.getElementById("p-sektor").value = p.sektor || "genel";
                document.getElementById("p-bolge").value = p.bolge || "";
                document.getElementById("p-calisan").value = p.calisan_sayisi ?? "";
                document.getElementById("p-ciro").value = p.yillik_ciro ?? "";
                document.getElementById("p-stok").value = p.giderler?.stok ?? "";
                document.getElementById("p-reklam").value = p.giderler?.reklam ?? "";
                document.getElementById("p-toplam-gider").value = p.giderler?.toplam ?? "";
                document.getElementById("p-arazi").value = p.arazi_buyuklugu_dekar ?? "";
                document.getElementById("p-urun").value = p.urun_turu ?? "";
                document.getElementById("p-tarim-kategori").value = p.tarim_kategori ?? "";
                onTarimKategoriDegisti();
                document.getElementById("p-urun").value = p.urun_turu ?? "";
                document.getElementById("p-ilk-yil").checked = !!p.ilk_yil_mi;
                document.getElementById("p-nace").value = p.nace_kodu ?? "";
                document.getElementById("p-sirket-turu").value = p.sirket_turu ?? "";
                document.getElementById("p-kurulus").value = p.kurulus_tarihi ?? "";
                const trlSec = document.getElementById("p-trl");
                trlSec.value = p.trl ? (p.trl <= 3 ? "1" : p.trl <= 6 ? "4" : "7") : "";
                document.querySelectorAll(".p-ozellik").forEach(cb => {
                    cb.checked = (p.ozellikler || []).includes(cb.value);
                });
                document.getElementById("p-kurucu-yasi").value = p.kurucu_yasi ?? "";
                document.getElementById("p-yatirim").value = p.planlanan_yatirim_tl ?? "";
                document.getElementById("p-ortaklik").value = p.baska_sirkette_ortak === true ? "evet" : p.baska_sirkette_ortak === false ? "hayir" : "";
                document.querySelectorAll(".p-sertifika").forEach(cb => {
                    cb.checked = (p.sertifikalar || []).includes(cb.value);
                });
                document.getElementById("p-kurulus-gideri").value = p.giderler?.kurulus ?? "";
                document.querySelectorAll(".p-hedef").forEach(cb => {
                    cb.checked = (p.hedefler || []).includes(cb.value);
                });
                toggleTarimAlanlari();
                toggleIlkYilAlani();
            } catch (e) {
                console.error("Error loading profile:", e);
            }
        }

        function toggleTarimAlanlari() {
            const isTarim = document.getElementById("p-sektor").value === "tarim";
            document.getElementById("tarim-alanlari").style.display = isTarim ? "grid" : "none";
            document.getElementById("tarim-hedefler").style.display = isTarim ? "flex" : "none";
        }

        function toggleIlkYilAlani() {
            const isIlkYil = document.getElementById("p-ilk-yil").checked;
            document.getElementById("ilk-yil-alani").style.display = isIlkYil ? "block" : "none";
        }

        // Kategoriye gore urun input'unun placeholder'ini ve oneri listesini
        // (datalist) daraltir - "sera" secildiginde "muz, domates" gibi, "hayvancilik"
        // secildiginde "sut, bal, et" gibi. Kullanicinin serbest yazmasina hala izin
        // veriyoruz (datalist zorunlu secim degil), sadece rehberlik ediyoruz.
        const KATEGORI_URUN_ONERILERI = {
            hayvancilik: ["hayvancılık", "süt", "bal", "et"],
            sebze_meyve: ["çilek", "muz", "domates", "biber", "salatalık", "patlıcan", "elma", "armut", "üzüm"],
            tahil_baklagil: ["buğday", "arpa", "mercimek", "nohut"],
            organik: ["çilek", "domates", "buğday", "elma"],
            sera: ["domates", "biber", "salatalık", "çilek", "muz"],
            sulama: [],
            makinelestirme: [],
            genel: [],
        };

        function onTarimKategoriDegisti() {
            const kategori = document.getElementById("p-tarim-kategori").value;
            const urunInput = document.getElementById("p-urun");
            const oneriler = KATEGORI_URUN_ONERILERI[kategori] || [];

            const datalist = document.getElementById("p-urun-liste");
            if (oneriler.length) {
                datalist.innerHTML = oneriler.map(u => `<option value="${escapeHtml(u)}">`).join("");
                urunInput.placeholder = `Örn: ${oneriler.slice(0, 3).join(", ")}`;
            } else {
                datalist.innerHTML = `
                    <option value="çilek"><option value="muz"><option value="domates"><option value="biber">
                    <option value="salatalık"><option value="patlıcan"><option value="elma"><option value="armut">
                    <option value="üzüm"><option value="zeytin"><option value="buğday"><option value="arpa">
                    <option value="mercimek"><option value="nohut"><option value="fındık"><option value="antep fıstığı">
                    <option value="hayvancılık"><option value="süt"><option value="bal">`;
                urunInput.placeholder = "Örn: çilek, muz, domates, buğday";
            }
        }

        function readProfilForm() {
            const hedefler = Array.from(document.querySelectorAll(".p-hedef:checked")).map(cb => cb.value);
            const stok = document.getElementById("p-stok").value;
            const reklam = document.getElementById("p-reklam").value;
            const toplamGider = document.getElementById("p-toplam-gider").value;
            const arazi = document.getElementById("p-arazi").value;
            const urun = document.getElementById("p-urun").value;
            const tarimKategori = document.getElementById("p-tarim-kategori").value;
            const ilkYil = document.getElementById("p-ilk-yil").checked;
            const kurulusGideri = document.getElementById("p-kurulus-gideri").value;

            let giderler = null;
            if (stok || reklam) {
                giderler = { stok: stok ? Number(stok) : null, reklam: reklam ? Number(reklam) : null };
            } else if (toplamGider) {
                giderler = { toplam: Number(toplamGider) };
            }
            if (ilkYil && kurulusGideri) {
                giderler = { ...(giderler || {}), kurulus: Number(kurulusGideri) };
            }

            return {
                sektor: document.getElementById("p-sektor").value,
                bolge: document.getElementById("p-bolge").value || null,
                calisan_sayisi: document.getElementById("p-calisan").value ? Number(document.getElementById("p-calisan").value) : null,
                yillik_ciro: document.getElementById("p-ciro").value ? Number(document.getElementById("p-ciro").value) : null,
                hedefler: hedefler.length ? hedefler : null,
                giderler: giderler,
                arazi_buyuklugu_dekar: arazi ? Number(arazi) : null,
                urun_turu: urun || null,
                tarim_kategori: tarimKategori || null,
                ilk_yil_mi: document.getElementById("p-ilk-yil").checked,
                nace_kodu: document.getElementById("p-nace").value.trim() || null,
                sirket_turu: document.getElementById("p-sirket-turu").value || null,
                kurulus_tarihi: document.getElementById("p-kurulus").value || null,
                trl: document.getElementById("p-trl").value ? Number(document.getElementById("p-trl").value) : null,
                ozellikler: Array.from(document.querySelectorAll(".p-ozellik:checked")).map(cb => cb.value),
                kurucu_yasi: document.getElementById("p-kurucu-yasi").value ? Number(document.getElementById("p-kurucu-yasi").value) : null,
                planlanan_yatirim_tl: document.getElementById("p-yatirim").value ? Number(document.getElementById("p-yatirim").value) : null,
                baska_sirkette_ortak: { evet: true, hayir: false }[document.getElementById("p-ortaklik").value] ?? null,
                sertifikalar: (() => {
                    const s = Array.from(document.querySelectorAll(".p-sertifika:checked")).map(cb => cb.value);
                    return s.length ? s : null;
                })(),
            };
        }

        document.addEventListener("DOMContentLoaded", () => {
            const sektorSelect = document.getElementById("p-sektor");
            if (sektorSelect) {
                sektorSelect.addEventListener("change", toggleTarimAlanlari);
            }
            const ilkYilCheckbox = document.getElementById("p-ilk-yil");
            if (ilkYilCheckbox) {
                ilkYilCheckbox.addEventListener("change", toggleIlkYilAlani);
            }
            const form = document.getElementById("profil-form");
            if (form) {
                form.addEventListener("submit", async (e) => {
                    e.preventDefault();
                    const mesajDiv = document.getElementById("profil-mesaj");
                    mesajDiv.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
                    try {
                        const res = await fetch(`${API_BASE}/profil`, {
                            method: "PUT",
                            headers: {
                                "Authorization": `Bearer ${authToken}`,
                                "Content-Type": "application/json"
                            },
                            body: JSON.stringify(readProfilForm())
                        });
                        if (!res.ok) {
                            const err = await res.json();
                            mesajDiv.innerHTML = `<div class="error">${escapeHtml(hataMetni(err))}</div>`;
                            return;
                        }
                        mesajDiv.innerHTML = `<div class="success">Profil kaydedildi.</div>`;
                        eslesmeYuklendi = false;
                        bolumeGit("destekler");
                            } catch (e2) {
                        mesajDiv.innerHTML = `<div class="error">Hata: ${e2.message}</div>`;
                    }
                });
            }
        });

        let eslesmeYuklendi = false;
        async function bulUygunDestekler() {
            eslesmeYuklendi = true;
            const section = document.getElementById("eslesme-section");
            const ozetDiv = document.getElementById("eslesme-ozet");
            const resultsDiv = document.getElementById("eslesme-results");
            section.style.display = "block";
            resultsDiv.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
            ozetDiv.innerHTML = "";

            try {
                const kapaliDahil = document.getElementById("kapali-goster")?.checked ? "?kapali_dahil=true" : "";
                const res = await fetch(`${API_BASE}/eslesme${kapaliDahil}`, {
                    headers: { "Authorization": `Bearer ${authToken}` }
                });

                if (res.status === 403) {
                    requirePlanUpgradeMessage(resultsDiv);
                    return;
                }
                if (res.status === 404) {
                    resultsDiv.innerHTML = `<div class="error">Önce yukarıdan profilinizi kaydedin.</div>`;
                    return;
                }
                if (!res.ok) {
                    const err = await res.json();
                    resultsDiv.innerHTML = `<div class="error">${escapeHtml(hataMetni(err))}</div>`;
                    return;
                }

                const data = await res.json();

                if (data.tahmini_toplam_destek_max > 0) {
                    ozetDiv.textContent = `Tahmini toplam alınabilecek destek: ₺${data.tahmini_toplam_destek_min.toLocaleString('tr-TR')} - ₺${data.tahmini_toplam_destek_max.toLocaleString('tr-TR')}`;
                    if (data.onizleme) {
                        // FREE plan önizlemesi: sunucu ilk 3 eşleşmeyi döner, toplamı bildirir.
                        ozetDiv.innerHTML = escapeHtml(ozetDiv.textContent) +
                            `<div class="onizleme-notu">FREE plan önizlemesi: ${data.toplam_eslesme} eşleşmeden ilk ${data.eslesen_tesvikler.length} gösteriliyor. ` +
                            `<a href="#" data-tikla="bolumeGit" data-arg="pricing">PRO'ya geçin</a>, tüm listeyi ve bütçe önerisini görün.</div>`;
                    }
                }

                if (!data.eslesen_tesvikler.length) {
                    resultsDiv.innerHTML = `<div class="error">Profilinize uygun destek bulunamadı. Sektör/hedef bilgilerinizi güncelleyin.</div>`;
                    return;
                }

                // Kıyaslama Tablosu: Aynı DAR alt_kategori'deki (hayvancilik, organik,
                // sulama vb.) 3+ destek varsa karşılaştır. Genel 'kategori' (örn. hepsi
                // "tarim") burada YETERİNCE AYIRT EDİCİ DEĞİL - Hayvancılık, Organik,
                // Sulama gibi birbirinden tamamen farklı destekler hepsi "tarim"
                // kategorisinde olduğu için kategoriye göre gruplarsak alakasız
                // destekler aynı tabloya düşer. alt_kategori olmayan (KOSGEB/TÜBİTAK/KGF
                // gibi) kayıtları da gruplamaya hiç dahil etmiyoruz.
                const kategoriGrouplar = {};
                data.eslesen_tesvikler.forEach(t => {
                    const altKategori = t.alt_kategori;
                    if (!altKategori) return;
                    if (!kategoriGrouplar[altKategori]) kategoriGrouplar[altKategori] = [];
                    kategoriGrouplar[altKategori].push(t);
                });

                let kiyaslamaTablosuHtml = '';
                for (const [kategori, destekler] of Object.entries(kategoriGrouplar)) {
                    if (destekler.length >= 3) {
                        kiyaslamaTablosuHtml += `
                        <div style="margin-top:30px; padding:20px; background:#F3F6F4; border-radius:8px; border-left:4px solid #0F5C4A;">
                            <h3 style="margin:0 0 15px 0; color:#15211D;">${kategori.charAt(0).toUpperCase() + kategori.slice(1)} Destekleri - Karşılaştırma</h3>
                            <table style="width:100%; border-collapse:collapse; font-size:13px;">
                                <thead>
                                    <tr style="background:#0F5C4A; color:white;">
                                        <th style="padding:10px; text-align:left;">Destek</th>
                                        <th style="padding:10px; text-align:left;">Kurum</th>
                                        <th style="padding:10px; text-align:center;">Tutar Aralığı</th>
                                        <th style="padding:10px; text-align:center;">Başvuru</th>
                                        <th style="padding:10px; text-align:left;">Başvuru Yeri</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${destekler.map((t, i) => `
                                    <tr style="border-bottom:1px solid #D9E1DD; background:${i % 2 === 0 ? 'white' : '#F3F6F4'};">
                                        <td style="padding:10px;"><strong>${escapeHtml(t.baslik)}</strong></td>
                                        <td style="padding:10px;">${escapeHtml(t.kurum)}</td>
                                        <td style="padding:10px; text-align:center; font-size:12px;">${t.tutari_min && t.tutari_max ? `₺${(t.tutari_min/1000).toFixed(0)}K - ₺${(t.tutari_max/1000).toFixed(0)}K` : escapeHtml(t.tesvil_tutari || '-')}</td>
                                        <td style="padding:10px; text-align:center; font-size:12px; color:#4F5D58;">${t.basvuru_suresi ? escapeHtml(t.basvuru_suresi.split(' ')[0]) : '-'}</td>
                                        <td style="padding:10px; font-size:12px;">${escapeHtml(t.basvuru_yeri || '-')}</td>
                                    </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>`;
                    }
                }

                // Kayıt metinleri web kazımasından gelir (üçüncü taraf içerik): her alan HTML'den
                // kaçırılır, bağlantılar yalnızca http(s) ise basılır (denetim 2026-10-07).
                resultsDiv.innerHTML = data.eslesen_tesvikler.map((t, idx) => `
                    <div class="result-card">
                        <div class="kurum">${escapeHtml(t.kurum)} · Skor: ${(t.skor * 100).toFixed(0)}%</div>
                        <div class="baslik">${escapeHtml(t.baslik)}</div>
                        ${t.aktif_mi === true
                            ? `<div style="display:inline-block; margin:4px 0 8px; padding:3px 10px; border-radius:100px; background:#E3F1EC; color:#0A4638; font-size:12px; font-weight:bold;">✓ Aktif olduğu doğrulandı</div>`
                            : t.aktif_mi === false
                            ? `<div style="display:inline-block; margin:4px 0 8px; padding:3px 10px; border-radius:100px; background:#EAF0ED; color:#4F5D58; font-size:12px; font-weight:bold;" title="Bu program şu an başvuru almıyor; ileride yeniden açılabilir.">Kapalı — şu an başvuru alınmıyor</div>`
                            : `<div style="display:inline-block; margin:4px 0 8px; padding:3px 10px; border-radius:100px; background:#FFF3DC; color:#8A5200; font-size:12px; font-weight:bold;" title="Bu programın hala başvuruya açık olduğu tarafımızca doğrulanmadı.">⚠ Aktifliği doğrulanmadı — kurumdan teyit edin</div>`}
                        ${t.cagri ? `<div class="cagri-cip${t.cagri.durum === "acik" ? " acik" : ""}">${escapeHtml(cagriOzeti(t.cagri))}</div>` : ""}
                        ${t.ozet ? `<div class="ozet">${escapeHtml(t.ozet)}</div>` : ""}
                        ${t.tesvil_tutari ? `<div class="meta"><span>${escapeHtml(t.tesvil_tutari)}</span></div>` : ""}
                        ${t.tutari_tahmini_profil ? `<div class="meta"><span>Tahmini: ₺${t.tutari_tahmini_profil.toLocaleString('tr-TR', {maximumFractionDigits:0})}</span></div>` : ""}
                        ${t.gerekce.length ? `<div class="meta" style="flex-direction:column; align-items:flex-start; gap:5px; margin-top:8px;">${t.gerekce.map(g => `<span>✓ ${escapeHtml(g)}</span>`).join("")}</div>` : ""}
                        ${t.eksik_kriterler.length ? `<div class="meta" style="flex-direction:column; align-items:flex-start; gap:5px; margin-top:8px; color:#8A5200;">${t.eksik_kriterler.map(g => `<span>⚠ ${escapeHtml(g)}</span>`).join("")}</div>` : ""}

                        <details style="margin-top:15px; padding-top:15px; border-top:1px solid #D9E1DD;">
                            <summary style="cursor:pointer; font-weight:bold; color:#0F5C4A;">Başvuru Rehberi</summary>
                            <div style="margin-top:10px; font-size:13px; line-height:1.6;">
                                ${t.tutari_hesaplama_formulu ? `<div style="margin-bottom:10px;"><strong>Tutar Hesaplama:</strong> ${escapeHtml(t.tutari_hesaplama_formulu)}</div>` : ""}
                                ${t.basvuru_suresi ? `<div style="margin-bottom:8px;"><strong>Başvuru Süresi:</strong> ${escapeHtml(t.basvuru_suresi)}</div>` : ""}
                                ${t.basvuru_yeri ? `<div style="margin-bottom:8px;"><strong>Başvuru Yeri:</strong> ${escapeHtml(t.basvuru_yeri)}</div>` : ""}
                                ${t.destek_verilme_suresi ? `<div style="margin-bottom:8px;"><strong>Destek Verilme Süresi:</strong> ${escapeHtml(t.destek_verilme_suresi)}</div>` : ""}
                                ${t.basvuru_sartlari && t.basvuru_sartlari.length ? `<div style="margin-bottom:8px;"><strong>Şartlar:</strong><ul style="margin:5px 0 0 20px;">${t.basvuru_sartlari.map(s => `<li>${escapeHtml(s)}</li>`).join("")}</ul></div>` : ""}
                                ${t.gerekli_belgeler && t.gerekli_belgeler.length ? `<div><strong>Gerekli Belgeler:</strong><ul style="margin:5px 0 0 20px;">${t.gerekli_belgeler.map(b => `<li>${escapeHtml(b)}</li>`).join("")}</ul></div>` : ""}
                                ${!t.basvuru_suresi && !t.basvuru_yeri && !(t.basvuru_sartlari && t.basvuru_sartlari.length) ? `
                                <div style="color:#8A5200;">Bu destek için şart/belge/tarih detayı henüz sistemimizde işlenmedi.${guvenliUrl(t.kaynak_url) ? ` Güncel ve kesin bilgi için <a href="${guvenliUrl(t.kaynak_url)}" target="_blank" rel="noopener">resmi kaynağı</a> inceleyin.` : " Kurumun resmi web sitesinden kontrol edin."}</div>
                                ` : ""}
                            </div>
                        </details>

                        ${guvenliUrl(t.kaynak_url) ? `<a href="${guvenliUrl(t.kaynak_url)}" target="_blank" rel="noopener" style="display:inline-block; margin-top:10px; padding:7px 14px; background:#0F5C4A; color:white; text-decoration:none; border-radius:5px; font-size:12px; font-weight:bold;">Resmi Kaynak</a>` : ""}
                        <button type="button" class="ikincil-btn" data-tikla="kontrolListesiAc" data-arg="${escapeHtml(String(t.id))}" style="margin-top:10px; padding:6px 12px; font-size:12px;">Kontrol listesi</button>
                    </div>
                `).join("") + kiyaslamaTablosuHtml;
            } catch (e) {
                resultsDiv.innerHTML = `<div class="error">Hata: ${e.message}</div>`;
            }
        }

        async function butceOnerisiAl() {
            const section = document.getElementById("butce-section");
            const resultsDiv = document.getElementById("butce-results");
            section.style.display = "block";
            resultsDiv.innerHTML = '<div class="loading"><div class="spinner"></div></div>';

            try {
                const res = await fetch(`${API_BASE}/butce-onerisi`, {
                    headers: { "Authorization": `Bearer ${authToken}` }
                });

                if (res.status === 403) {
                    requirePlanUpgradeMessage(resultsDiv);
                    return;
                }
                if (res.status === 404) {
                    resultsDiv.innerHTML = `<div class="error">Önce yukarıdan profilinizi kaydedin.</div>`;
                    return;
                }
                if (!res.ok) {
                    const err = await res.json();
                    resultsDiv.innerHTML = `<div class="error">${escapeHtml(hataMetni(err))}</div>`;
                    return;
                }

                const b = await res.json();
                const fmt = (n) => `₺${Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}`;

                const girdiEtiketleri = {
                    gubre: "Gübre", ilac: "Tarımsal İlaç", yem: "Hayvan Yemi",
                    bina_sera: "Bina/Sera Yapımı", makine_bakim: "Makine Bakımı",
                };

                let girdiKartiHtml = "";
                if (b.tarim_girdi_enflasyonu) {
                    const siraliGirdiler = Object.entries(b.tarim_girdi_enflasyonu)
                        .filter(([, v]) => v != null)
                        .sort(([, a], [, c]) => c - a);

                    girdiKartiHtml = `
                    <div class="stat-card" style="margin-top:20px;">
                        <h3>Tarımsal Girdi Fiyat Artışı <span style="font-weight:normal; color:#4F5D58; font-size:12px;">(Son 1 Yıl, TÜİK)</span></h3>
                        <div class="girdi-enflasyon-grid">
                            ${siraliGirdiler.map(([anahtar, deger], i) => `
                                <div class="girdi-enflasyon-item ${i === 0 ? "en-yuksek" : ""}">
                                    <div class="deger">%${deger}</div>
                                    <div class="etiket">${girdiEtiketleri[anahtar] || anahtar}</div>
                                </div>
                            `).join("")}
                        </div>
                    </div>`;
                }

                let urunFiyatiHtml = "";
                if (b.guncel_urun_fiyati && b.guncel_urun_fiyati.kaynak_tipi === "hal_cilek") {
                    const uf = b.guncel_urun_fiyati;
                    const kaliteEtiketleri = { sofralik_standart: "Sofralık Standart", sofralik_premium: "Sofralık Premium", sanayilik_recellik: "Sanayilik/Reçellik" };
                    urunFiyatiHtml = `
                    <div class="stat-card" style="margin-top:20px; border-left-color:#1E6B3A;">
                        <h3>Güncel Hal Fiyatı <span style="font-weight:normal; color:#4F5D58; font-size:12px;">(${uf.veri_tarihi})</span></h3>
                        <div style="display:flex; gap:30px; flex-wrap:wrap; margin-top:12px;">
                            ${uf.kalite_bazli_fiyatlar.map(k => `
                                <div>
                                    <div style="font-size:20px; font-weight:bold; color:#1E6B3A;">₺${k.fiyat_kg.toFixed(2)}/kg</div>
                                    <div style="font-size:11px; color:#4F5D58;">${kaliteEtiketleri[k.kalite_sinifi] || k.kalite_sinifi}${k.hacim_kg != null ? ` · ${fmt(k.hacim_kg)} kg hacim` : ""}</div>
                                </div>
                            `).join("")}
                        </div>
                        <p style="font-size:11px; color:#4F5D58; margin-top:10px;">${uf.kaynak}. Bölgenize ve kalite sınıfınıza göre gerçek teklifler farklılık gösterebilir.</p>
                    </div>`;
                } else if (b.guncel_urun_fiyati && b.guncel_urun_fiyati.kaynak_tipi === "hal_genel") {
                    const uf = b.guncel_urun_fiyati;
                    urunFiyatiHtml = `
                    <div class="stat-card" style="margin-top:20px; border-left-color:#1E6B3A;">
                        <h3>Güncel Hal Fiyatı — ${uf.urun_adi} <span style="font-weight:normal; color:#4F5D58; font-size:12px;">(${uf.veri_tarihi})</span></h3>
                        <div style="display:flex; gap:24px; flex-wrap:wrap; margin-top:12px;">
                            ${uf.kalemler.map(k => `
                                <div>
                                    <div style="font-size:18px; font-weight:bold; color:#1E6B3A;">₺${k.fiyat_kg.toFixed(2)}/kg</div>
                                    <div style="font-size:11px; color:#4F5D58;">${k.urun_cinsi} · ${k.urun_turu}${k.miktar_kg != null ? ` · ${fmt(k.miktar_kg)} kg` : ""}</div>
                                </div>
                            `).join("")}
                        </div>
                        <p style="font-size:11px; color:#4F5D58; margin-top:10px;">${uf.kaynak}. Bölgenize ve çeşide göre gerçek teklifler farklılık gösterebilir.</p>
                    </div>`;
                } else if (b.guncel_urun_fiyati) {
                    const uf = b.guncel_urun_fiyati;
                    urunFiyatiHtml = `
                    <div class="stat-card" style="margin-top:20px; border-left-color:#1E6B3A;">
                        <h3>Güncel Ürün Fiyatı <span style="font-weight:normal; color:#4F5D58; font-size:12px;">(TMO ${uf.sezon} sezonu)</span></h3>
                        <div style="display:flex; gap:30px; flex-wrap:wrap; margin-top:12px;">
                            <div>
                                <div style="font-size:20px; font-weight:bold; color:#1E6B3A;">${fmt(uf.alim_fiyati_ton)}/ton</div>
                                <div style="font-size:11px; color:#4F5D58;">TMO garanti alım fiyatı</div>
                            </div>
                            <div>
                                <div style="font-size:20px; font-weight:bold; color:#1E6B3A;">${fmt(uf.destekli_gelir_ton)}/ton</div>
                                <div style="font-size:11px; color:#4F5D58;">Destekler dahil tahmini gelir</div>
                            </div>
                        </div>
                        <p style="font-size:11px; color:#4F5D58; margin-top:10px;">${uf.urun_adi} için ${uf.kaynak}. Piyasada bu taban fiyatın üzerinde teklif de alabilirsiniz — özel alıcılarla pazarlık ederken bu rakamı referans olarak kullanın.</p>
                    </div>`;
                }

                let ihracatFiyatiHtml = "";
                if (b.guncel_ihracat_fiyati) {
                    const ifz = b.guncel_ihracat_fiyati;
                    ihracatFiyatiHtml = `
                    <div class="stat-card" style="margin-top:20px; border-left-color:#e67e22;">
                        <h3>İhracat Referans Fiyatı <span style="font-weight:normal; color:#4F5D58; font-size:12px;">(${ifz.veri_tarihi})</span></h3>
                        <div style="display:flex; gap:24px; flex-wrap:wrap; margin-top:12px;">
                            ${ifz.kalemler.map(k => `
                                <div>
                                    <div style="font-size:18px; font-weight:bold; color:#d35400;">₺${k.fiyat_kg.toFixed(2)}/kg</div>
                                    <div style="font-size:11px; color:#4F5D58;">${k.urun_cinsi} · ${k.urun_turu}${k.miktar_kg != null ? ` · ${fmt(k.miktar_kg)} kg` : ""}</div>
                                </div>
                            `).join("")}
                        </div>
                        <p style="font-size:11px; color:#4F5D58; margin-top:10px;">${ifz.kaynak}. Gümrük/ihracat beyanında kullanılan resmi referans fiyattır, gerçek satış fiyatınız farklı olabilir.</p>
                    </div>`;
                }

                let disTicaretHtml = "";
                if (b.tarim_dis_ticaret) {
                    const dt = b.tarim_dis_ticaret;
                    const acikMi = dt.denge_milyon_usd < 0;
                    disTicaretHtml = `
                    <div class="stat-card" style="margin-top:20px; border-left-color:${acikMi ? "#B3261E" : "#1E6B3A"};">
                        <h3>Tarım Sektörü Dış Ticareti <span style="font-weight:normal; color:#4F5D58; font-size:12px;">(TÜİK/EVDS, aylık)</span></h3>
                        <div style="display:flex; gap:24px; flex-wrap:wrap; margin-top:12px;">
                            <div>
                                <div style="font-size:18px; font-weight:bold; color:#1E6B3A;">$${dt.ihracat_milyon_usd.toLocaleString('tr-TR')}M</div>
                                <div style="font-size:11px; color:#4F5D58;">İhracat</div>
                            </div>
                            <div>
                                <div style="font-size:18px; font-weight:bold; color:#B3261E;">$${dt.ithalat_milyon_usd.toLocaleString('tr-TR')}M</div>
                                <div style="font-size:11px; color:#4F5D58;">İthalat</div>
                            </div>
                            <div>
                                <div style="font-size:18px; font-weight:bold; color:${acikMi ? "#B3261E" : "#1E6B3A"};">${acikMi ? "-" : "+"}$${Math.abs(dt.denge_milyon_usd).toLocaleString('tr-TR')}M</div>
                                <div style="font-size:11px; color:#4F5D58;">${acikMi ? "Dış ticaret açığı" : "Dış ticaret fazlası"}</div>
                            </div>
                        </div>
                        <p style="font-size:11px; color:#4F5D58; margin-top:10px;">Sektörün genel rekabet gücüne dair bir referanstır, işletmenizin ihracat/ithalat durumunu yansıtmaz.</p>
                    </div>`;
                }

                let urunVeriYokHtml = "";
                if (b.urun_veri_yok_mesaji) {
                    urunVeriYokHtml = `
                    <div class="stat-card" style="margin-top:20px; border-left-color:#4F5D58; background:#F3F6F4;">
                        <h3 style="display:flex; align-items:center; gap:8px;">Ürün Bazlı Veri Yok</h3>
                        <p style="font-size:13px; color:#4F5D58; margin-top:8px; line-height:1.5;">${b.urun_veri_yok_mesaji}</p>
                    </div>`;
                }

                let bolgeselTavsiyeHtml = "";
                if (b.bolgesel_tavsiye) {
                    const bt = b.bolgesel_tavsiye;
                    bolgeselTavsiyeHtml = `
                    <div class="stat-card" style="margin-top:20px; border-left-color:#0F5C4A;">
                        <h3 style="display:flex; align-items:center; gap:8px;">${bt.bolge_adi} - Bölgesel Tarım Tavsiyesi</h3>
                        <div style="display:flex; flex-wrap:wrap; gap:6px; margin:10px 0;">
                            ${bt.one_cikan_urunler.map(u => `<span style="background:#E3F1EC; color:#0A4638; padding:4px 10px; border-radius:12px; font-size:12px;">${u}</span>`).join("")}
                        </div>
                        <p style="font-size:13px; color:#15211D; line-height:1.6;">${bt.tavsiye}</p>
                        <p style="font-size:11px; color:#4F5D58; margin-top:8px;">${bt.kaynak}</p>
                    </div>`;
                }

                let enYuksekBanner = "";
                if (b.en_yuksek_artan_girdi) {
                    enYuksekBanner = `
                    <div class="note-item note-highlight" style="margin-top:20px;">
                        <span class="note-icon"></span>
                        <span><strong>En hızlı artan gideriniz: ${b.en_yuksek_artan_girdi.etiket}</strong> — son 1 yılda %${b.en_yuksek_artan_girdi.artis} arttı.
                        Bütçenizde bu kalem için pay ayırırken önceliklendirin; tam gübre/ilaç türü ve dozu için İl/İlçe Tarım Müdürlüğü'nden toprak tahlili bazlı tavsiye alın.</span>
                    </div>`;
                }

                // Notlari turune gore ikon/renk ile ayri kutucuklara bol; tarim girdi
                // ozeti ayri bir kart+banner ile zaten gosterildigi icin metin
                // tekrarini onlemek adina o notu genel listeden cikar.
                const notIkonla = (metin) => {
                    if (metin.includes("TUIK Tarimsal Girdi") || metin.includes("Tarımsal Girdi")) return null;
                    if (metin.includes("altinda") || metin.includes("altında")) return { tip: "note-info", ikon: "" };
                    if (metin.includes("uzerinde") || metin.includes("üzerinde")) return { tip: "note-warning", ikon: "" };
                    if (metin.includes("araligina uygun") || metin.includes("aralığına uygun")) return { tip: "note-good", ikon: "" };
                    if (metin.includes("Ilk yil") || metin.includes("İlk yil") || metin.includes("İlk yıl")) return { tip: "note-warning", ikon: "" };
                    if (metin.includes("TUFE") || metin.includes("TÜFE")) return { tip: "note-info", ikon: "" };
                    if (metin.includes("kar orani") || metin.includes("kâr oranı")) return { tip: "note-info", ikon: "" };
                    if (metin.includes("benchmark bulunamadi") || metin.includes("benchmark bulunamadı")) return { tip: "note-info", ikon: "ℹ️" };
                    return { tip: "note-info", ikon: "ℹ️" };
                };

                const notlarHtml = b.notlar
                    .map((metin) => {
                        const stil = notIkonla(metin);
                        if (!stil) return "";
                        return `<div class="note-item ${stil.tip}"><span class="note-icon">${stil.ikon}</span><span>${metin}</span></div>`;
                    })
                    .filter(Boolean)
                    .join("");

                const analistPaneliHtml = b.analist_onerileri && b.analist_onerileri.length ? `
                    <div class="analist-paneli">
                        <div class="baslik">Analist Önerileri</div>
                        <div class="alt-baslik">Profilinize göre otomatik oluşturulan, sektör ortalamalarına dayalı yol gösterici öneriler — muhasebe/yatırım danışmanlığı yerine geçmez.</div>
                        <div class="analist-oneri-list">
                            ${b.analist_onerileri.map((oneri, i) => `
                                <div class="analist-oneri-item">
                                    <span class="sira">${i + 1}</span>
                                    <span>${oneri}</span>
                                </div>
                            `).join("")}
                        </div>
                    </div>
                ` : "";

                resultsDiv.innerHTML = `
                    ${analistPaneliHtml}
                    <div class="stats">
                        <div class="stat-card">
                            <h3>Sektör Ortalamasına Göre Stok Maliyeti</h3>
                            <p style="color:#4F5D58; font-size:12px; margin:2px 0 6px;">Cironuza göre sektör aralığı; harcama hedefi değil, kıyas ölçüsüdür.</p>
                            <div class="value" style="font-size:20px;">${fmt(b.stok_maliyeti_min)} - ${fmt(b.stok_maliyeti_max)}</div>
                            ${b.gelecek_yil_stok_min != null ? `<p style="color:#2980b9; margin-top:8px;">Önümüzdeki 12 ay (TÜFE düzeltmeli): <b>${fmt(b.gelecek_yil_stok_min)} - ${fmt(b.gelecek_yil_stok_max)}</b></p>` : ""}
                            ${b.mevcut_stok_gideri != null ? `<p style="color:#4F5D58; margin-top:8px;">Mevcut gideriniz: ${fmt(b.mevcut_stok_gideri)}${b.gider_sapma_yuzdesi != null ? ` <span style="font-weight:bold; color:${b.gider_sapma_yuzdesi < 0 ? '#e67e22' : '#B3261E'};">(sektör ortalamasından %${Math.abs(b.gider_sapma_yuzdesi).toFixed(0)} ${b.gider_sapma_yuzdesi < 0 ? 'düşük' : 'yüksek'})</span>` : ""}</p>` : ""}
                        </div>
                        <div class="stat-card">
                            <h3>Sektör Ortalamasına Göre Reklam Bütçesi</h3>
                            <p style="color:#4F5D58; font-size:12px; margin:2px 0 6px;">Cironuza göre sektör aralığı; harcama hedefi değil, kıyas ölçüsüdür.</p>
                            <div class="value" style="font-size:20px;">${fmt(b.reklam_butcesi_min)} - ${fmt(b.reklam_butcesi_max)}</div>
                            ${b.gelecek_yil_reklam_min != null ? `<p style="color:#2980b9; margin-top:8px;">Önümüzdeki 12 ay (TÜFE düzeltmeli): <b>${fmt(b.gelecek_yil_reklam_min)} - ${fmt(b.gelecek_yil_reklam_max)}</b></p>` : ""}
                            ${b.mevcut_reklam_gideri != null ? `<p style="color:#4F5D58; margin-top:8px;">Mevcut gideriniz: ${fmt(b.mevcut_reklam_gideri)}</p>` : ""}
                        </div>
                        ${b.yillik_tufe != null ? `
                        <div class="stat-card">
                            <h3>Yıllık TÜFE</h3>
                            <div class="value" style="font-size:20px;">%${b.yillik_tufe}</div>
                        </div>` : ""}
                        ${b.sektor_net_kar_orani != null ? `
                        <div class="stat-card">
                            <h3>Sektör Net Kâr Oranı</h3>
                            <div class="value" style="font-size:20px;">%${(b.sektor_net_kar_orani * 100).toFixed(1)}</div>
                            <p style="color:#4F5D58; margin-top:8px;">TCMB Sektör Bilançoları (net kâr / net satış)</p>
                        </div>` : ""}
                    </div>
                    ${girdiKartiHtml}
                    ${urunFiyatiHtml}
                    ${ihracatFiyatiHtml}
                    ${disTicaretHtml}
                    ${urunVeriYokHtml}
                    ${bolgeselTavsiyeHtml}
                    ${enYuksekBanner}
                    ${notlarHtml ? `<div class="note-list" style="margin-top:14px;">${notlarHtml}</div>` : ""}
                `;
            } catch (e) {
                resultsDiv.innerHTML = `<div class="error">Hata: ${e.message}</div>`;
            }
        }

        function logout() {
            localStorage.removeItem("auth_token");
            window.location.href = "/";
        }

        // Search on Enter
        document.addEventListener("DOMContentLoaded", () => {
            const searchInput = document.getElementById("search-input");
            if (searchInput) {
                searchInput.addEventListener("keypress", (e) => {
                    if (e.key === "Enter") performSearch();
                });
            }
        });

        // CSP (script-src 'self'): satır içi onclick/onchange yasak. Öğeler data-tikla / data-degisim ile adlandırılır,
        // tek dinleyici yalnızca bu listedeki işlevleri çağırır (sonradan innerHTML ile basılan öğeler de dahil).
        // data-arg: işleve giden tek argüman.
        function bolumeGit(bolum) {
            const link = document.querySelector(`[data-section="${bolum}"]`);
            if (link) link.click();
        }
        const EYLEMLER = {
            performSearch: () => performSearch(),
            bulUygunDestekler: () => bulUygunDestekler(),
            butceOnerisiAl: () => butceOnerisiAl(),
            hesabiSil: () => hesabiSil(),
            downgradeToFree: () => downgradeToFree(),
            upgradePlan: (el) => upgradePlan(el.dataset.arg),
            tekrarSor: (el) => tekrarSor(el.dataset.arg),
            bolumeGit: (el) => bolumeGit(el.dataset.arg),
            onTarimKategoriDegisti: () => onTarimKategoriDegisti(),
            rizaDegistir: (el) => rizaDegistir(el),
            soruAnlamaDegistir: (el) => soruAnlamaDegistir(el),
            kapaliGosterDegistir: () => bulUygunDestekler(),
            ozetEylem: (el) => ozetEylem(el),
            rehberGizle: () => rehberGizle(),
            kontrolListesiAc: (el) => kontrolListesiAc(el.dataset.arg),
            klKaydet: (el) => klKaydet(el),
            // "Hiçbiri yok" ile bir sertifika aynı anda seçilemez (sunucu da reddeder; app/schemas.py).
            sertifikaSecimi: (el) => {
                if (!el.checked) return;
                document.querySelectorAll(".p-sertifika").forEach(cb => {
                    if (cb !== el && (el.value === "hicbiri" || cb.value === "hicbiri")) cb.checked = false;
                });
            },
            kontrolListesiYazdir: () => kontrolListesiYazdir(),
            kontrolListesiWord: (el) => kontrolListesiWord(el),
            kontrolListesiKaldir: (el) => kontrolListesiKaldir(el.dataset.arg),
            basvurularYukle: () => basvurularYukle(),
            taslakOlustur: (el) => taslakOlustur(el),
            taslakKopyala: () => taslakKopyala(),
            sihirbazAc: () => sihirbazAc(),
            sihirbazGonder: (el) => sihirbazGonder(el),
            sihirbazSatirEkle: (el) => sihirbazSatirEkle(el),
            sihirbazHesapla: () => sihirbazHesapla(),
            ikasYenile: () => ikasYenile(),
            ikasBaglantiKes: () => ikasBaglantiKes(),
            hazirlikIsaretle: (el) => hazirlikIsaretle(el),
            eihracatHesapla: (el) => eihracatHesapla(el),
        };
        function eylemBagla(olay, oznitelik) {
            document.addEventListener(olay, (e) => {
                const el = e.target.closest(`[${oznitelik}]`);
                if (!el || el.disabled) return;
                const islev = EYLEMLER[el.getAttribute(oznitelik)];
                if (!islev) return;
                if (el.tagName === "A") e.preventDefault();
                islev(el, e);
            });
        }
        eylemBagla("click", "data-tikla");
        eylemBagla("change", "data-degisim");
