> **Ön taslak — resmi başvuru formu değildir.** Bu metni kurumun güncel başvuru formuna aktarın; [DOLDURUN: …] ile işaretli yerleri kendi bilgilerinizle tamamlayın ve tüm rakamları kontrol edin.

## A.3 Proje Kısa Tanıtımı

**Proje adı:** Üretim hattı için akıllı sensör ve arıza tahmin yazılımı

**Konu:** Mevcut CNC hattına titreşim sensörleri eklenmesi ve makine öğrenmesine dayalı bir arıza tahmini modülü geliştirilmesi.

**Amaç:** Plansız duruşları önceden öngörerek üretim kayıplarını azaltmak. Firma beyanına göre plansız duruşlar yılda yaklaşık 40 saat üretim kaybına yol açmaktadır. [DOLDURUN: Bu verinin kaynağı (bakım kayıtları, üretim raporu vb.) ve CNC hattının firmaya mı, pilot müşteriye mi ait olduğu]

**Beklenen çıktı:** CNC tezgâhlarından titreşim verisi toplayan sensör ve edge cihaz altyapısı, bu verilerle eğitilmiş arıza tahmin modeli ve pilot uygulamada doğrulanmış bir yazılım modülü. [DOLDURUN: Çıktının ürün adı/biçimi, örneğin lisanslanabilir yazılım, SaaS ya da gömülü modül]

## B.1 Projenin Çağrı Konusuyla İlişkisi ve Hedefleri

Proje, 1501 TÜBİTAK Sanayi Ar-Ge Projeleri Destekleme Programı kapsamında sunulacaktır. Program, sistematik bir temelde yürütülen yenilikçi faaliyetleri ve bunların yeni ürün ya da süreçlere dönüştürülmesini destekler. Proje bu çerçevede, endüstriyel titreşim verisinden arıza öngörüsü üreten yeni bir yazılım ürünü/süreci geliştirmeyi hedeflemektedir.

[DOLDURUN: 2026-2 çağrı metninde belirli bir öncelikli alan/tema varsa projenin bu temayla ilişkisi]

**Hedefler:**
1. CNC hattına titreşim sensörlerinin ve edge cihazın entegre edilmesi.
2. Sistematik veri toplanması ve arıza tahmini için makine öğrenmesi modelinin geliştirilip eğitilmesi.
3. Geliştirilen modülün pilot uygulamada sahada doğrulanması.
4. Plansız duruşa bağlı üretim kaybının azaltılması. [DOLDURUN: hedeflenen azalma miktarı]

**Uygunluk notu:** Firmanın Türkiye'de yerleşik, sermaye şirketi statüsünde bir KOBİ olduğunu (profil: limited şirket, Ankara, 12 çalışan) belgelerle teyit edin. Projede yer alan Ar-Ge faaliyetlerinin başvurudan önce tamamlanmamış olduğunu açıkça belirtin. Bu çağrı döneminde kuruluş başına en fazla 2 proje önerisi sunulabildiğini de dikkate alın.

## B.2 Projenin Teknoloji Düzeyi

**Ulusal ve uluslararası güncel durum:** [DOLDURUN: Titreşim tabanlı kestirimci bakım ve makine öğrenmesiyle arıza tahmini alanındaki mevcut ticari çözümler, akademik yaklaşımlar ve standartlar; kaynak gösterilerek]

**Mevcut yaklaşımların sınırlılıkları:** [DOLDURUN: Mevcut çözümlerin firmanın hedeflediği CNC hattı için yetersiz kaldığı noktalar, örneğin maliyet, entegrasyon güçlüğü, yerel veri işleme eksikliği, model doğruluğu]

**Projenin özgün katkısı:** Proje, titreşim sensörlerinden gelen verinin edge cihaz üzerinde toplanmasını ve makine öğrenmesi tabanlı arıza tahmini modülüyle birleştirilmesini öngörmektedir. [DOLDURUN: Projenin teknik özgünlüğü, örneğin kullanılacak özgün öznitelik çıkarımı, model mimarisi, edge üzerinde çıkarım (inference) yaklaşımı, CNC'ye özgü arıza sınıfları]

**Projenin başlangıç noktası:** [DOLDURUN: Firmanın bu konudaki mevcut bilgi birikimi ve projenin hangi teknik düzeyden başlayacağı. Tamamlanmış Ar-Ge çalışmaları destek kapsamına girmez.]

## B.3 Projenin Somut / Ölçülebilir Hedeflerle Tanıtımı ve Çözüm Yaklaşımları (Ar-Ge Sistematiği)

**Ölçülebilir başarı ölçütleri:**

| Başarı ölçütü | Mevcut durum | Hedef değer | Ölçüm yöntemi |
|---|---|---|---|
| Plansız duruşa bağlı yıllık üretim kaybı | Yaklaşık 40 saat/yıl (firma beyanı) | [DOLDURUN] | [DOLDURUN] |
| Arıza tahmin modelinin doğruluk metriği (ör. kesinlik/duyarlılık) | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Arızanın ne kadar önceden öngörülebildiği (erken uyarı süresi) | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Sensör entegre edilen tezgâh sayısı | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Veri toplama sürekliliği / veri kaybı oranı | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |

**Çözüm yaklaşımı ve yöntem:**
1. **Sensör entegrasyonu:** Titreşim sensörlerinin CNC tezgâhlarına yerleştirilmesi ve edge cihaza bağlanması. [DOLDURUN: sensör tipi, örnekleme frekansı, haberleşme protokolü]
2. **Veri toplama ve model eğitimi:** Normal çalışma ve arıza durumlarına ait verilerin toplanması, etiketlenmesi ve makine öğrenmesi modelinin eğitilmesi. [DOLDURUN: veri ön işleme adımları, aday algoritmalar, doğrulama yöntemi]
3. **Pilot uygulama:** Modelin gerçek üretim koşullarında çalıştırılması ve tahminlerin gerçekleşen duruşlarla karşılaştırılması. [DOLDURUN: pilot süresi, pilot ortamı]

**Ar-Ge belirsizlikleri:** [DOLDURUN: Projenin çözmeyi amaçladığı teknik belirsizlikler, örneğin gürültülü sahada anlamlı sinyal ayrıştırma, sınırlı arıza verisiyle model eğitimi]

## B.4 Projenin Yenilikçi Yönleri

**Benzer ürün/sistemlerle karşılaştırma:**

| Özellik | Proje çıktısı | Benzer çözüm 1 | Benzer çözüm 2 |
|---|---|---|---|
| Ürün/firma adı | Üretim hattı için akıllı sensör ve arıza tahmin yazılımı | [DOLDURUN] | [DOLDURUN] |
| Veri kaynağı | Titreşim sensörleri | [DOLDURUN] | [DOLDURUN] |
| Veri işleme yeri | Edge cihaz + [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Tahmin yöntemi | Makine öğrenmesi | [DOLDURUN] | [DOLDURUN] |
| Maliyet | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |

**Yenilik düzeyi:** [DOLDURUN: Firma için mi, ülke için mi, dünya için mi yeni olduğu ve gerekçesi]

**Yenilikçi unsurlar:** [DOLDURUN: Projeyi mevcut çözümlerden ayıran teknik ve işlevsel farklar]

## C.1 İş Planı

Proje süresi programa göre en fazla 36 ay olabilir. Firma beyanında yazılım geliştirme personeli 12 ay olarak planlanmıştır. [DOLDURUN: toplam proje süresi ve başlangıç tarihi]

| İP No | İş paketi | Süre (ay) | Başlangıç–bitiş ayı | Maliyet unsurları | Çıktı |
|---|---|---|---|---|---|
| İP1 | Sensör entegrasyonu | [DOLDURUN] | [DOLDURUN] | Sensör seti ve edge cihaz; yazılım geliştirme personeli | [DOLDURUN] |
| İP2 | Veri toplama ve model eğitimi | [DOLDURUN] | [DOLDURUN] | Yazılım geliştirme personeli; [DOLDURUN] | [DOLDURUN] |
| İP3 | Pilot uygulama | [DOLDURUN] | [DOLDURUN] | Yazılım geliştirme personeli; [DOLDURUN] | [DOLDURUN] |

**Bütçe özeti (PRODİS bütçe tablolarına aktarılacak):**

| Gider kodu | Gider türü | Kalem | Tutar |
|---|---|---|---|
| M011 | Personel | Yazılım geliştirme personeli (12 ay) | 1.800.000 TL |
| M012 | Seyahat | [DOLDURUN] | [DOLDURUN] |
| M013 | Alet/Teçhizat/Yazılım/Yayın | Sensör seti ve edge cihaz | 320.000 TL |
| M014 | Ar-Ge ve test kuruluşlarına yaptırılan işler | [DOLDURUN] | [DOLDURUN] |
| M015 | Hizmet alımı | [DOLDURUN] | [DOLDURUN] |
| M016 | Malzeme | [DOLDURUN] | [DOLDURUN] |
| | **Toplam (hesaplandı)** | | **2.120.000 TL** |

- Sensör setinin M013 (teçhizat) mı yoksa M016 (malzeme) mi altında gösterileceğini TÜBİTAK gider tanımlarına göre teyit edin.
- Personel kaleminin kişi ve ay bazında dağılımını girin: [DOLDURUN].
- **M030 Dönemsel giderler tablosu:** [DOLDURUN: giderlerin dönemlere dağılımı]

## C.2 Proje Yönetimi ve Organizasyonu

| Görev | Ad Soyad | Unvan/uzmanlık | Projedeki sorumluluk | Projede çalışma oranı/ay |
|---|---|---|---|---|
| Proje yürütücüsü | [DOLDURUN] | [DOLDURUN] | Proje koordinasyonu ve raporlama | [DOLDURUN] |
| Yazılım geliştirme | [DOLDURUN] | [DOLDURUN] | Arıza tahmin modülü ve model geliştirme | [DOLDURUN] |
| Donanım/sensör entegrasyonu | [DOLDURUN] | [DOLDURUN] | Sensör ve edge cihaz kurulumu | [DOLDURUN] |
| [DOLDURUN] | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |

**Yönetim ve izleme:** [DOLDURUN: İlerleme toplantılarının sıklığı, iş paketi kontrol noktaları, sapma durumunda karar mekanizması, TÜBİTAK dönem raporlarının hazırlanma sorumluluğu]

**Dış paydaşlar:** [DOLDURUN: Varsa danışman, üniversite ya da pilot uygulama ortağı]

## C.3 Kuruluş Altyapısı

Firma, Ankara'da faaliyet gösteren, NACE 62.01 (bilgisayar programlama faaliyetleri) kodlu, 12 çalışanlı bir limited şirkettir. Yıllık cirosu 14.500.000 TL'dir.

- **Ar-Ge yapılanması:** [DOLDURUN: Ar-Ge birimi/ekibi, varsa Ar-Ge veya tasarım merkezi belgesi, teknokent yerleşimi]
- **Ekipman ve yazılım altyapısı:** [DOLDURUN: Mevcut donanım, geliştirme ortamı, model eğitimi için hesaplama kaynakları]
- **Deneyim:** [DOLDURUN: Endüstriyel yazılım, IoT, veri analitiği veya makine öğrenmesi alanında daha önce yürütülen projeler ve varsa önceki TÜBİTAK projeleri]
- **Pilot ortamı:** [DOLDURUN: CNC hattına erişimin nasıl sağlanacağı; hat firmaya ait değilse ortaklık veya protokol bilgisi]

## D.1 Ekonomik Öngörüler

**Ticari başarı potansiyeli:** Firma beyanına göre plansız duruşlar yılda yaklaşık 40 saat üretim kaybına neden olmaktadır. Arıza tahmini, bu kayıpları azaltmaya yönelik bir çözüm olarak konumlanmaktadır. [DOLDURUN: Ürünün ticarileştirme modeli, örneğin lisans, abonelik ya da proje bazlı satış]

**Hedef pazar ve müşteriler:** [DOLDURUN: Hedef sektörler (ör. CNC kullanan imalat işletmeleri), pazar büyüklüğü, potansiyel müşteri profili; kaynak gösterilerek]

**İthal ürün ikamesi:** [DOLDURUN: Yurt dışından temin edilen muadil çözümler ve ikame potansiyeli]

**Ekonomik getiri tahmini:** [DOLDURUN: Proje sonrası öngörülen satış adedi/geliri, maliyet tasarrufu; varsayımlarıyla birlikte]

**İhracat potansiyeli:** [DOLDURUN: Varsa hedef ülkeler ve kanallar]

## D.2 Ulusal Kazanımlar

- **Bilgi birikimine katkı:** Endüstriyel titreşim verisi ile makine öğrenmesine dayalı arıza tahmini konusunda firma içinde bilgi birikimi oluşacaktır. [DOLDURUN: ulusal düzeydeki katkı]
- **Patent/lisans beklentisi:** [DOLDURUN: Başvurusu planlanan patent, faydalı model ya da yazılım tescili]
- **Üniversite-sanayi işbirliği:** [DOLDURUN: Varsa iş birliği yapılacak üniversite veya araştırma kuruluşu ve kapsamı. Yoksa bu durumu belirtin.]
- **Yeni istihdam:** [DOLDURUN: Proje kapsamında ya da sonrasında planlanan nitelikli istihdam sayısı ve profili]
- **Yayın/sunum:** [DOLDURUN: varsa]

## E.1 Risk ve Finansman Yönetimi

**Teknik ve ticari riskler:**

| Risk | Olasılık | Etki | Önlem / B planı |
|---|---|---|---|
| Sensör verisinde gürültü veya yetersiz veri kalitesi | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Model eğitimi için yeterli arıza örneği bulunamaması | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Edge cihaz ile CNC hattı arasında entegrasyon sorunları | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Pilot uygulamada hedeflenen performansa ulaşılamaması | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Ticari benimsenme / pazar riski | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |
| Kilit personel kaybı | [DOLDURUN] | [DOLDURUN] | [DOLDURUN] |

**Finansman:**
- Toplam proje bütçesi (hesaplandı): **2.120.000 TL**
- Talep edilebilecek TÜBİTAK desteği (hesaplandı, 2.120.000 TL × %75): **1.590.000 TL**
- %75 oranı, firmanın desteklenen ilk 5 projesi için geçerlidir. Firmanın daha önce desteklenen proje sayısını teyit edin. 6. ve sonraki projelerde oran %60'tır.
- Firmanın karşılayacağı pay ve kaynağı: [DOLDURUN: öz kaynak, kredi vb.]
- Destek ödemeleri gerçekleşen harcamalara göre yapıldığından, giderlerin önceden finanse edilmesine yönelik nakit akışı planını belirtin: [DOLDURUN]

**Başvuru bilgisi:** Başvuru PRODİS üzerinden (https://eteydeb.tubitak.gov.tr) yapılır. 2026-2 çağrısının takvimi şöyledir:
- Açılış: 20.07.2026
- Kuruluş bazlı ön kayıt son günü: 22.10.2026 (23:59)
- Kapanış: 26.10.2026

Proje öneri formu ile şirket kuruluş/faaliyet belgelerini hazır bulundurun.

## 6. Hazırlanacak belgeler ve şartlar

Kontrol listenizden; kurumun güncel listesiyle teyit edin.

- [ ] Türkiye'de yerleşik, sermaye şirketi statüsünde bir KOBİ olmak
- [ ] Proje başvurusundan önce tamamlanmış Ar-Ge faaliyetleri desteklenmez
- [ ] Bu çağrı döneminde kuruluş başına en fazla 2 proje önerisi sunulabilir (2026-2 çağrı metni)
