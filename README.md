# YouTube Liste Sıralama

YouTube oynatma listelerini **süreye, izlenmeye, başlığa veya kanala göre** sıralayan küçük bir Chrome / Edge eklentisi.

*A small Chrome/Edge extension that sorts, searches and plays YouTube playlists by duration, views, title or channel. [English below](#english).*

![En uzundan kısaya sıralanmış bir oynatma listesi](docs/siralama.png)

## Neler yapar?

| Özellik | Açıklama |
|---|---|
| **Sıralama** | Süre (en uzun / en kısa), izlenme (en çok / en az), başlık ve kanal (A-Z) |
| **Listede arama** | Başlık veya kanal adıyla anında süzer. Türkçe karakter ve büyük/küçük harf fark etmez: `cisini` → `ÇİŞİNİ` |
| **Bu sırayla oynat** | Videoları ekranda gördüğün sırayla yeni sekmede oynatır (bir seferde en çok 50 video) |
| **Silinen videolar** | Silinmiş veya gizliye alınmış videoları gösterir ya da yalnızca onları listeler; adını archive.org'da aramak için bağlantı verir |
| **Özet** | Video sayısını ve listenin toplam süresini yazar |

![Aramayla süzülüp en kısadan uzuna sıralanmış liste](docs/arama.png)

Listenin kendisi hiç değişmez, yalnızca ekrandaki görünümü sıralanır. Seçtiğin sıralama her liste için ayrı ayrı hatırlanır.

## Kurulum

1. Depoyu indir ve silmeyeceğin bir klasöre koy:
   - **Git ile (güncellemesi kolay):** `git clone https://github.com/fthapaydin/youtoube_list_sort.git`
   - **Git olmadan:** [ZIP olarak indir](https://github.com/fthapaydin/youtoube_list_sort/archive/refs/heads/main.zip) ve klasöre çıkar.
2. Tarayıcıda `chrome://extensions` sayfasını aç (Edge'de `edge://extensions`).
3. **Geliştirici modu**nu aç ve açık bırak. Kapatırsan tarayıcı eklentiyi devre dışı bırakır.
4. **Paketlenmemiş öğe yükle**'ye bas ve klasörü seç.
5. YouTube'da bir oynatma listesi aç. Sıralama kutuları listenin üstünde çıkar.

## Güncelleme

1. Git ile kurduysan klasördeki `guncelle.bat` dosyasını çalıştır (veya `git pull`). ZIP ile kurduysan yeni ZIP'i aynı klasörün üzerine çıkar.
2. `chrome://extensions` sayfasında eklentinin yenile (↻) simgesine bas.
3. YouTube sekmesini yenile.

## Sık sorulanlar

**Uzun listede neden bekliyorum?**
Sıralama için YouTube'un listenin tamamını yüklemesi gerekir ve videolar 100'er 100'er gelir. Sonuçlar bu sırada da sıralı görünür, yükleme bitince kesinleşir. "Yalnızca silinenler" daha hızlıdır, çünkü diğer videolar hiç çizilmez.

**YouTube'un "Manuel" sıralama menüsü nereye gitti?**
Eklentinin sıralaması açıkken gizlenir. "YouTube sırası"nı seçince geri gelir.

**Aynı izlenmeye sahip görünen videolar neden karışık?**
YouTube sayıları yuvarlar ("1,2 Mn" gibi), eklenti de bu yuvarlanmış değerleri kullanır.

**Verilerim bir yere gidiyor mu?**
Hayır. Eklenti yalnızca YouTube'da çalışır, seçimlerini tarayıcında saklar ve kendi başına hiçbir yere veri göndermez. "Arşivde ara" bağlantısına basarsan video archive.org'da açılır.

**Kutular görünmüyor ya da sıralama bozuldu.**
YouTube tasarımını değiştirmiş olabilir. [Sorun bildir](https://github.com/fthapaydin/youtoube_list_sort/issues) ve mümkünse ekran görüntüsü ekle.

## English

Adds a toolbar above any YouTube playlist to:

- sort by duration, views, title or channel
- search within the playlist
- play the videos in the order shown (up to 50 at a time)
- reveal deleted or private videos

Your playlist itself is never modified, and the extension sends no data anywhere on its own. The interface is in Turkish; view counts are read correctly when YouTube is set to Turkish or English.

**Install:** clone or [download](https://github.com/fthapaydin/youtoube_list_sort/archive/refs/heads/main.zip) this repository, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select the folder.

---

Bu proje YouTube veya Google ile bağlantılı değildir.
