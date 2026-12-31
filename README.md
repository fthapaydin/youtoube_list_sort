<div align="center">

<img src="docs/logo.svg" width="104" alt="YouTube Liste Sıralama logosu">

# YouTube Liste Sıralama

**Upuzun YouTube oynatma listelerini süreye, izlenmeye, başlığa veya kanala göre sırala.**

![Chrome 111+](https://img.shields.io/badge/Chrome-111%2B-4285F4?logo=googlechrome&logoColor=white)
![Edge](https://img.shields.io/badge/Edge-destekleniyor-0078D7)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-34A853)
![Veri toplamaz](https://img.shields.io/badge/veri_toplama-yok-555)

[Kurulum](#kurulum) · [Güncelleme](#güncelleme) · [Sık sorulanlar](#sık-sorulanlar) · [English](#english)

<img src="docs/tanitim.gif" alt="Bir listenin süreye ve izlenmeye göre sıralanması, sonra listede arama yapılması">

</div>

## Neler yapar?

- **↕️ Sıralar:** en uzun, en kısa, en çok izlenen, en az izlenen, başlık (A-Z), kanal (A-Z).
- **🔎 Listede arar:** başlığa veya kanala göre anında süzer. Türkçe karakter fark etmez: `cisini` yazınca `ÇİŞİNİ` de çıkar.
- **▶️ Bu sırayla oynatır:** videoları ekranda gördüğün sırayla yeni sekmede açar (bir seferde en çok 50 video).
- **👻 Silinenleri bulur:** silinmiş veya gizliye alınmış videoları gösterir, archive.org'da aramak için bağlantı verir.
- **⏱️ Toplar:** listedeki video sayısını ve toplam süreyi yazar.

> [!NOTE]
> Listenin kendisi hiç değişmez, yalnızca ekrandaki görünümü sıralanır. Seçtiğin sıralama her liste için ayrı hatırlanır.

<div align="center">
<img src="docs/silinenler.png" width="720" alt="Silinen videoların arşiv bağlantısıyla birlikte göründüğü bir liste">
</div>

## Kurulum

1. Eklentiyi indir ve silmeyeceğin bir klasöre koy:
   - **ZIP ile:** [buradan indir](https://github.com/fthapaydin/youtoube_list_sort/archive/refs/heads/main.zip) ve klasöre çıkar.
   - **Git ile (güncellemesi daha kolay):**
     ```
     git clone https://github.com/fthapaydin/youtoube_list_sort.git
     ```
2. Tarayıcıda `chrome://extensions` sayfasını aç (Edge'de `edge://extensions`).
3. **Geliştirici modu**nu aç.
4. **Paketlenmemiş öğe yükle**'ye bas ve klasörü seç.
5. YouTube'da bir oynatma listesi aç. Sıralama kutuları listenin üstünde çıkar.

> [!IMPORTANT]
> Geliştirici modunu açık bırak. Kapatırsan tarayıcı eklentiyi devre dışı bırakır.

## Güncelleme

1. Git ile kurduysan klasördeki `guncelle.bat` dosyasını çalıştır (veya `git pull`). ZIP ile kurduysan yeni ZIP'i aynı klasörün üzerine çıkar.
2. `chrome://extensions` sayfasında eklentinin yenile (↻) simgesine bas.
3. YouTube sekmesini yenile.

## Sık sorulanlar

<details>
<summary><b>Uzun listede neden bekliyorum?</b></summary>

Doğru sıralamak için listenin tamamını bilmek gerekir ve YouTube videoları 100'er 100'er verir. Eklenti bunları arka planda tarar (kabaca 1000 video için 5 saniye), sonra hepsini tek seferde sıralı gösterir. Tarama bitince sıralamayı değiştirmek bir saniyeden kısa sürer.
</details>

<details>
<summary><b>YouTube'un "Manuel" sıralama menüsü nereye gitti?</b></summary>

Eklentinin sıralaması açıkken gizlenir. "YouTube sırası"nı seçince geri gelir.
</details>

<details>
<summary><b>Aynı izlenmeye sahip görünen videolar neden karışık?</b></summary>

YouTube sayıları yuvarlar ("1,2 Mn" gibi), eklenti de bu yuvarlanmış değerleri kullanır.
</details>

<details>
<summary><b>Verilerim bir yere gidiyor mu?</b></summary>

Hayır. Eklenti yalnızca YouTube'da çalışır ve seçimlerini tarayıcında saklar. Sıralarken listeyi YouTube'un kendisinden ister, başka hiçbir yere veri göndermez. "Arşivde ara" bağlantısına basarsan video archive.org'da açılır.
</details>

<details>
<summary><b>Kutular görünmüyor ya da sıralama bozuldu.</b></summary>

YouTube tasarımını değiştirmiş olabilir. [Sorun bildir](https://github.com/fthapaydin/youtoube_list_sort/issues) ve mümkünse ekran görüntüsü ekle.
</details>

## English

Adds a toolbar above any YouTube playlist to:

- **sort** by duration, views, title or channel
- **search** within the playlist
- **play** the videos in the order shown (up to 50 at a time)
- **reveal** deleted or private videos

Your playlist itself is never modified, and no data is sent anywhere except YouTube. The interface is in Turkish; view counts are read correctly when YouTube is set to Turkish or English.

**Install:** clone or [download](https://github.com/fthapaydin/youtoube_list_sort/archive/refs/heads/main.zip) this repository, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the folder.

---

<div align="center"><sub>Bu proje YouTube veya Google ile bağlantılı değildir.</sub></div>
