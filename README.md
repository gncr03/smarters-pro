# IPTV Smarters Pro — Android TV (Yatay / Landscape)

Android TV kumanda (D-Pad) uyumlu, yatay (`sensorLandscape`) ekran kilitli, Xtream Codes API & M3U destekli IPTV Smarters Pro uygulaması.

## Özellikler
- **Yatay Android TV Arayüzü**: 720p, 1080p ve 4K Android TV ekranlarına uyumlu sabit 16:9 yatay düzen.
- **TV Kumandası (D-Pad) Desteği**: Yön tuşları (`▲ ▼ ◄ ►`), `OK/Enter` ve `Geri` tuşlarıyla tam gezinme ve belirgin odak halkası.
- **Doğrudan APK Çalışma**: Capacitor Native HTTP ve cleartext HTTP desteği sayesinde harici sunucu gerekmeden Xtream Codes API, M3U URL ve HLS yayınlarını doğrudan açar.
- **Otomatik APK Derleme (GitHub Actions)**: Kod GitHub'a gönderildiğinde APK otomatik olarak derlenir ve **Releases** sekmesine yüklenir.

## GitHub'a Yükleme ve APK İndirme Adımları
1. AI Studio sağ üst menüsündeki **GitHub'a Kaydet (Save to GitHub)** seçeneğiyle yeni bir GitHub deposu oluşturup projeyi gönderin (veya projeyi indirip kendi GitHub deponuza `git push` yapın).
2. GitHub deponuzda **Actions** sekmesini açın — **"Build Android TV Landscape APK"** iş akışı otomatik olarak başlayacaktır.
3. Derleme (~2–3 dakika) bittiğinde **Releases** bölümünden veya **Actions → Artifacts** kısmından **`SmartersPro-AndroidTV-Landscape.apk`** dosyasını indirip Android TV cihazınıza kurun.
