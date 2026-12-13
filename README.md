# Ders Özetleyici

Yapay zeka (Claude) ile ders dokümanlarından ayarlanabilir detayda özet ve ders notu çıkaran, iPhone'a kurulabilen web uygulaması (PWA).

## Kurulum

### 1. API anahtarı
**Ücretsiz (önerilen): Google Gemini**
1. https://aistudio.google.com/apikey adresinde Google hesabınla giriş yap.
2. **Create API key** ile anahtar oluştur ve kopyala (`AIza…`). Kredi kartı gerekmez.
3. Uygulamada **Ayarlar → Google Gemini · Ücretsiz** seçiliyken anahtarı yapıştır.

Ücretsiz katmanda günlük/dakikalık istek sınırı vardır. Model "Otomatik" iken bir modelin kotası dolarsa uygulama sıradaki ücretsiz Gemini modeline geçer (Gemini 4 Hydrogen → 3.8 Flash → 3.6 Flash → 3.5 Flash-Lite → 3.1 Flash-Lite). Google ücretsiz katmandaki içerikleri ürün geliştirmek için kullanabilir.

**Ücretli (en yüksek kalite): Anthropic Claude**
1. https://console.anthropic.com adresinde hesap aç, **Billing**'den kredi yükle.
2. **API Keys → Create Key** ile anahtar oluştur (`sk-ant-…`).
3. Uygulamada **Ayarlar → Anthropic Claude** seç ve anahtarı yapıştır.

### 2. GitHub Pages ile yayınlama
1. Bu dosyaları bir GitHub deposuna koy (depo **Public** olmalı; ücretsiz hesapta Pages yalnızca açık depolarda çalışır).
2. Depoda **Settings → Pages** → *Source: Deploy from a branch* → *Branch: main / (root)* → **Save**.
3. 1–2 dakika sonra adres hazır olur: `https://KULLANICI_ADI.github.io/DEPO_ADI/`

> Depo açık olsa da API anahtarın kodda değil, yalnızca telefonunda saklanır.

### 3. iPhone'a kurulum
1. Adresi **Safari** ile aç.
2. Alttaki **Paylaş** (kare ve yukarı ok) düğmesine dokun.
3. **Ana Ekrana Ekle** → **Ekle**.
4. Ana ekrandaki **Özetleyici** simgesinden aç, **Ayarlar**'a API anahtarını yapıştır, **Bağlantıyı test et**.

## Kullanım
- PDF, Word (.docx), metin dosyası, ders notu fotoğrafı seç veya metin yapıştır.
- Detay seviyesini seç: Kısa → Maksimum. *Gelişmiş seçenekler*den biçim, kavram sözlüğü, sınav soruları vb. ekle.
- **PDF indir**: Özeti düzgün biçimli bir PDF olarak indirir. iPhone'da paylaşım menüsü açılır, oradan **Dosyalara Kaydet**'i seç.
- **İngilizceye çevir**: Özetin İngilizce çevirisini hazırlar. Üstteki Orijinal / English düğmesiyle iki dil arasında geçiş yapabilir, İngilizce hali de PDF olarak indirebilirsin.
- Özet bittikten sonra alttaki kutudan takip isteği gönderebilirsin ("2. bölümü genişlet", "10 test sorusu yaz").
- Uzun özetlerde sınır dolarsa **Kaldığı yerden devam et** düğmesi çıkar.
- Özet yazılırken uygulamadan çıkma; iOS arka plandaki bağlantıyı keser.

## Maliyet (yaklaşık)
Gemini ücretsiz katmanı: 0 $. Claude kullanırsan:
| Model | 1M giriş token | 1M çıkış token | 20 sayfalık PDF, çok detaylı özet |
|---|---|---|---|
| Opus 5.5 (varsayılan) | $4 | $20 | ≈ $0.25–0.60 |
| Sonnet 5.5 | $2 | $10 | ≈ $0.12–0.30 |
| Haiku 5.5 | $0.10 | $0.50 | ≈ $0.01–0.02 |

Her özetin altında gerçek kullanım ve tahmini maliyet gösterilir.
