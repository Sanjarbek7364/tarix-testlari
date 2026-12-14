# Tarix testlari

Offline ishlaydigan tarix testlari, mahalliy profillar va natijalar. Android ilovasi Capacitor orqali yig‘iladi.

## Hozirgi holat

`upgrade/professional-v2` — 2.0 ustida ishlanayotgan **sinov branchi**. U yakuniy 2.0.0 relizi emas. Hozir veb-versiya `1.10.0`, Android asosiy versiyasi `1.9.1`, paket versiyasi `1.0.0`. `npm test` bu farqni ko‘rsatadi; yakuniy reliz uchun `node scripts/check-release.cjs --strict-versions` ularning bir xil bo‘lishini talab qiladi.

Sinov APK nomi **Tarix testlari — Sinov**, Android identifikatori `uz.tarix.test.preview`. U avvalgi `uz.tarix.test` ilovasi yoniga alohida o‘rnatiladi. Avvalgi ilovadagi natijalarni saqlash uchun uni o‘chirish talab qilinmaydi. Sinov nusxasining mahalliy profillari alohida bo‘ladi. Release identifikatori `uz.tarix.test` saqlangan.

Google provayderining Firebase konsolida yoqilgani hali ilovada haqiqiy Google kirishi ishlayotganini bildirmaydi. Amaldagi kirish mahalliy ilova profili va parolidan foydalanadi. Tayyorlangan `auth.js` moduli hozir o‘chiq; native konfiguratsiya, server ruxsatlari va ma’lumotlar ko‘chirilishi yakunlanmagan. Batafsil: [autentifikatsiya va ko‘chirish rejasi](docs/auth-migration.md).

## Tuzilma

- `www/` — Android va veb uchun ilova.
- `www/data/books.js` — test savollari.
- `www/data/config.js` — token paketlari va mavjud xizmat sozlamalari.
- `www/boot.js` — ilovani ochish, offline tiklanish va yangilanish.
- `tests/` — to‘lov, natijalar, offline yangilanish va tayyorlangan auth moduli tekshiruvlari.
- `android/` — native Android loyiha.

## Tekshirish va APK yig‘ish

Node.js 24, Java 21 va Android SDK talab qilinadi. Hozirgi loyiha SDK 37 dan foydalanadi; SDK Manager paket nomi `platforms;android-37.0`.

```sh
npm ci
npm test
npx cap sync android
cd android
bash gradlew assembleDebug --no-daemon
```

APK: `android/app/build/outputs/apk/debug/app-debug.apk`.

GitHub Actions’dagi **Build test APK** natijasida `tarix-testlari-preview-apk` arxivi yaratiladi. Sinov imzosi keyingi yig‘ilishlar uchun Actions cache’da qayta ishlatiladi; u production imzosi o‘rniga ishlatilmaydi.

`npm audit` aniqlagan `tar` zaifligini tuzatish uchun transitive dependency `8.1.7` ga aniq biriktirilgan. Bu o‘zgarishdan so‘ng `npm ci`, `cap sync` va Android yig‘ilishi tekshirilishi kerak.

## Yakuniy relizga qolgan ishlar

1. Firebase Android konfiguratsiyasi va imzo fingerprintlari bilan haqiqiy Google kirishini ulash.
2. Server tekshiradigan foydalanuvchi, administrator va to‘lov ruxsatlarini yo‘lga qo‘yish; eski hisoblarni saqlab ko‘chirish.
3. Yangilanishlar uchun kriptografik tekshiruv va production reliz jarayonini yakunlash.
4. Avvalgi ilovani ustidan yangilash uchun uning haqiqiy imzo kalitini ishlatish va qurilmada tekshirish.
5. Veb, Android va paket versiyalarini bir xil 2.0.0 reliziga tayyorlash.

Mavjud testlar server qoidalari joylashtirilganini yoki haqiqiy telefonda Google kirishi ishlayotganini tasdiqlamaydi. Imzolar va tekshiruv tafsilotlari: [sinov qaydlari](docs/preview-checks.md).

## Kompyuterga o‘rnatish va natijalarni sinxronlash

1. Ilovaning HTTPS manzilini Windows’da Chrome yoki Edge orqali oching.
2. **Kompyuterga o‘rnatish** tugmasini bosing. O‘rnatilgan ilovani Windows menyusidan qayta ochishingiz mumkin.
3. Telefon va kompyuterda bir xil Google hisobi bilan kiring. **Natijalar → Hozir sinxronlash** ikkala qurilmadagi eng yaxshi mavzu natijalarini birlashtiradi. Bir qurilmada testni tugatgach, natijani ko‘rish uchun ikkinchi qurilmada shu tugmani bosing.
4. Google ulanishi vaqtincha ishlamasa, **Sahifam → Hisob → Natijalar zaxirasi** orqali saqlangan faylni ikkinchi qurilmada bir xil email bilan ochilgan profilga yuklang.

### Veb-ilovani joylash

Bu tarmoqdagi `www/` papkasi Firebase Hosting uchun sozlangan. Ilovani veb va Android uchun bir xil Firebase loyihasiga ulang. Firebase Authentication’da Google provayderi yoqilganini va veb-ilova manzili **Authorized domains** ro‘yxatida ekanini tekshiring. Google kirishi va natijalarni yozish uchun loyiha [Firestore qoidalari](firebase/README.md#coordinated-production-cutover) ham faol bo‘lishi kerak.

Firebase loyihasiga ruxsati bor hisob bilan veb fayllarni joylang.

```sh
firebase deploy --only hosting --project tarix-testlari
```
