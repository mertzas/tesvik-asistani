# Geri bildirim (2026-12-01) ve plan

## Ham notlar
acknowledgement, kolay ara yüz, edbis kaydı, Teşvik appi sağa kaydırarak sürtünmeyi azaltmak. İşlevsel mvp. her soru
cevaplandığında altta bar da olacak; çoğu insan indirecek ama onboardingten dönecek. Giriş yapılabiliyor ve hızlıca dahil
olabiliyor olmaları lazım. modelin seni en iyi matchlediği bir program varsa highlightlayabilir. az teşvik gösterilmesi
lazım. genel bir chatbot da kurulabilir. UI/UX iyileştirilmesi. Gelir modeli. Freemium; teşvik programlarının
detaylarından ve akıcılığından emin olmak. kullanıcıyı tam direkte eden aksiyon planı. lead generation; teşvik
danışmanlıklarını match making yapabilen bir uygulama. monetization kesin oturtmalı. breakeven olarak ilerlenebilir.
lead generation firmalar. e-mail otomasyonu ile iletişim. planlar; iki farklı model (danışmana yönlendirme; doğrudan
teşvik danışmanlığı uygulaması).

## Mevcut durumla karşılaştırma
| Geri bildirim | Bugün | Gereken |
|---|---|---|
| Hızlı dahil olma | Kayıt 4 alan + tek uzun profil formu; değer ancak sonra görünüyor | Kayıtsız 4 soru → sonuç → kaydetmek için kayıt (yeni kimliksiz eşleşme uç noktası) |
| Her soruda ilerleme çubuğu | Yok | Soru başına ekran + çubuk |
| Sağa kaydırma | Yok | Program kartları: sağa = takip et, sola = ilgilenmiyorum; düğme karşılığı da olmalı |
| En iyi eşleşmeyi öne çıkar, az göster | Ücretsizde 3, skor sıralı; birçok kayıt %100 | 1 öne çıkan + 2; skor eşitliğini bozan ikincil ölçüt (başvuruya açıklık, tutar, süre) ve "neden" |
| Aksiyon planı | Web'de kontrol listesi ve taslak var; mobilde yok | Mobilde "sıradaki adım": şartlar, belgeler, son tarih |
| Genel chatbot | Kayıtlara dayalı yerel danışman | Dış model ücretli ve KVKK m.9 ister; şimdilik ertele |
| E-posta otomasyonu | SMTP çalışmıyor | SMTP + açık rıza + İYS (6563) |
| Danışman eşleştirme | Yok | Açık rızalı "danışman istiyorum" talebi |
| EDBİS kaydı, acknowledgement | Anlamı netleşmedi | Mert'ten açıklama |

## Gelir modelleri
**A — Danışmana yönlendirme (lead):** kullanıcı açık rızayla talep bırakır; danışman nitelikli talep başına öder.
**B — Kendi danışmanlığı:** dosya hazırlığı ücretli hizmet; gelir yüksek, emek ölçeklenmez, sorumluluk bizde.

Öneri: önce A, elle (concierge) eşleştirme; B yalnız A'da talep doğrulanınca.

Başabaş (aylık): N* = F / (p − c)
F sabit gider, p nitelikli talep başına ücret, c talep başına eleme maliyeti.
VARSAYIM (ölçülmedi): F = 3.000 TL, p = 750 TL, c = 150 TL → N* = 5 talep/ay. Kurucu emeği F içinde değil.

Ödeme notu: uygulama içinde dijital abonelik satışı Play Faturalandırma gerektirir; danışmanlık gerçek dünya hizmetidir.

## İlk 90 gün
- 0–30: onboarding (4 soru, çubuk, öne çıkan eşleşme), olay ölçümü (hangi adımda düşüyor), KVKK alanları.
- 31–60: kaydırmalı kartlar, mobil aksiyon planı, "danışman istiyorum" talebi; 5 danışmanlık firmasıyla görüşme.
- 61–90: elle eşleştirme, ilk ücretli talep denemesi, SMTP ve hatırlatma e-postaları.

## Vazgeçme / yön değiştirme ölçütleri (öneri)
- Onboarding tamamlama < %40 (en az 100 başlayan) → akışı yeniden tasarla.
- 60. günde ödemeye razı danışman < 2 → A modeli bu haliyle yürümüyor.
- 90. günde nitelikli talep < 5/ay → kanal ya da segment değiştir (tek segment: ör. imalat KOBİ).

## Yayın öncesi engeller (değişmedi)
KVKK `DOLDURULACAK` alanları (danışmana veri aktarımı için aydınlatma ve açık rıza metni de), SMTP, bayat veri.
