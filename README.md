# Tarix testlari – APK yasash

Papka tuzilishi: `www/` – tayyor veb-ilova (offline ishlaydi, PWA).
- `www/data/books.js` – barcha savollar (yangi mavzu shu yerga qo'shiladi)
- `www/data/config.js` – token narxlari, taymer (25 daq.), to'g'ri/xato tokenlar

## Antigravity uchun topshiriq (nusxalab bering)
"Bu papkadagi `www/` veb-ilovani Capacitor yordamida Android APK qilib ber.
appId: uz.tarix.test, appName: Tarix testlari, webDir: www.
`npm init`, `@capacitor/core @capacitor/cli @capacitor/android` o'rnat,
`npx cap init`, `npx cap add android`, `npx cap sync`, so'ng
`cd android && ./gradlew assembleDebug` bilan APK yig'. Tayyor APK yo'lini ayt.
Ilova ikonkasi uchun `www/icons/icon-512.png` dan foydalan. Ilova portret rejimida bo'lsin."

APK: android/app/build/outputs/apk/debug/app-debug.apk
Telefonda o'rnatishda "noma'lum manbalarga ruxsat" yoqilishi kerak.

## Muhim
- Google orqali kirish va serverda token saqlash hali yo'q (Firebase keyin qo'shiladi).
- Hozir tokenlar har bir telefonning o'zida saqlanadi.
