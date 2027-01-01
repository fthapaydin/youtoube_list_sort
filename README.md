<div align="center">

<img src="docs/kapak.svg" alt="YouTube Liste Sıralama: upuzun oynatma listelerini istediğin gibi sırala">

![Chrome 111+](https://img.shields.io/badge/Chrome-111%2B-4285F4?logo=googlechrome&logoColor=white)
![Edge](https://img.shields.io/badge/Edge-destekleniyor-0078D7)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-34A853)
![Veri toplamaz](https://img.shields.io/badge/veri_toplama-yok-555)

**[⬇️ İndir](https://github.com/fthapaydin/youtoube_list_sort/archive/refs/heads/main.zip)** · [Kurulum](#kurulum) · [Güncelleme](#güncelleme) · [Sık sorulanlar](#sık-sorulanlar) · [English](#english)

<img src="docs/tanitim.gif" alt="Bir listenin süreye ve izlenmeye göre sıralanması, sonra listede arama yapılması">

</div>

## Neler yapar?

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/sirala.png" alt="En çok izlenene göre sıralanmış liste">
<h3>Sıralar</h3>
Süreye, izlenmeye, başlığa veya kanala göre. Seçimin her liste için ayrı hatırlanır.
</td>
<td width="50%" valign="top">
<img src="docs/ara.png" alt="Listede puzzle kelimesinin aranması">
<h3>Listede arar</h3>
Başlığa veya kanala göre süzer. Türkçe karakter fark etmez: <code>cisini</code> yazınca <code>ÇİŞİNİ</code> de çıkar.
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/oynat.png" alt="Listeyi ekrandaki sırayla oynatan düğme">
<h3>Bu sırayla oynatır</h3>
Videoları ekranda gördüğün sırayla yeni sekmede açar. Bir seferde en çok 50 video.
</td>
<td width="50%" valign="top">
<img src="docs/silinenler.png" alt="Silinen ve gizli videoların arşiv bağlantısıyla göründüğü liste">
<h3>Silinenleri ve gizlileri bulur</h3>
İkisini birlikte ya da ayrı ayrı gösterir, archive.org'da aramak için bağlantı verir.
</td>
</tr>
</table>

Listedeki video sayısını ve toplam süreyi de yazar.

> [!NOTE]
> Listenin kendisi hiç değişmez, yalnızca ekrandaki görünümü sıralanır.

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

Doğru sıralamak için listenin tamamını bilmek gerekir ve YouTube videoları 100'er 100'er verir. Eklenti bunları arka planda tarar (bilgisayarına göre 1000 video için yaklaşık 5-10 saniye), sonra hepsini tek seferde sıralı gösterir. Sonradan sıralamayı değiştirmek daha kısa sürer, çünkü liste yeniden taranmaz.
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
<summary><b>"YouTube bu videoyu saklıyor" ne demek?</b></summary>

YouTube, bulunduğun ülkede kapalı olanlar gibi bazı videoları listeden sessizce çıkarır. Eklenti bunları "Yalnızca gizliler" seçeneğinde ve sıralı listede gösterir, ama açılacaklarının garantisi yoktur.
</details>

<details>
<summary><b>Gizli videoyu izleyebilir miyim?</b></summary>

Hayır. Gizli videoyu yalnızca sahibi ve izin verdiği kişiler açabilir. Eklenti listende hangi videoların gizliye alındığını gösterir; eski adını "Arşivde ara" ile bulmayı deneyebilirsin.
</details>

<details>
<summary><b>Verilerim bir yere gidiyor mu?</b></summary>

Hayır. Eklenti yalnızca YouTube'da çalışır ve seçimlerini tarayıcında saklar. Listeyi ve bir videonun silinmiş mi gizli mi olduğunu YouTube'un kendisinden sorar, başka hiçbir yere veri göndermez. "Arşivde ara" bağlantısına basarsan video archive.org'da açılır.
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
- **reveal** deleted and private videos, together or separately

Your playlist itself is never modified, and no data is sent anywhere except YouTube. The interface is in Turkish; view counts are read correctly when YouTube is set to Turkish or English.

**Install:** clone or [download](https://github.com/fthapaydin/youtoube_list_sort/archive/refs/heads/main.zip) this repository, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the folder.

---

<div align="center"><sub>Bu proje YouTube veya Google ile bağlantılı değildir.</sub></div>
