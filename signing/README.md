# مفاتيح توقيع تطبيق أندرويد (tv.cinema)

كل نسخ أندرويد من 1.4 (build 227) وطالع لازم تتوقّع بالمفتاح اللي هنا، وإلا الجهاز بيرفض التحديث.

| | |
| --- | --- |
| الملف | `salwa-release.jks` (PKCS12) |
| الاسم جوه المفتاح | `salwa` |
| كلمة السر | في `storepass.txt` (نفسها للمخزن وللمفتاح) |
| بصمة الشهادة SHA-256 | `cec36682f59fa24e300d8b783a4a2fe8a57334b1b924c44b8e878cdbbe3ae726` |
| الشهادة نفسها | `salwa-release-cert.pem` |
| صلاحية الشهادة | لحد 2054 |

## ليه المفتاح هنا

النسخ من 8.5 لحد 1.3 كانت متوقّعة بمفتاح الديبج القديم اللي كان على جهاز ويندوز، واتفقد. عشان كده نسخة 1.4 متوقّعة بمفتاح جديد، ومحتاجة تتشال القديمة الأول وتتثبت من الأول. المفتاح ده متخزّن هنا عشان ميتفقدش تاني.

**تحذير:** الريبو ده عام، يعني المفتاح وكلمة السر مكشوفين لأي حد. اللي يعمل APK موقّع بالمفتاح ده الجهاز هيقبله كتحديث لو اتداس عليه بنفس الباكدج `tv.cinema` — لكنه مش هيقدر ينشر على الـrelease بدون توكن الحساب. لو ده مش مقبول، اعمل مفتاح جديد وحدّث الملفات دي، وكل نسخة جديدة بعده هتحتاج شيل وتثبيت من الأول.

## إزاي تبني وتوقّع نسخة جديدة

المشروع بيتبني بإعادة تجميع الأصول على الـAPK السابق (مفيش Gradle في البيئة):

```bash
# 1) فك الـAPK السابق وحط الأصول الجديدة
unzip -q SalwaMovies-227.apk -d app && rm -rf app/META-INF
cp assets/* app/assets/
# عدّل رقم الإصدار في AndroidManifest.xml (versionCode/versionName)

# 2) اجمع وضبط المحاذاة
zip -r -X unsigned.apk . -x 'META-INF/*'      # resources.arsc لازم يكون مخزّن مش مضغوط
zipalign -f -p 4 unsigned.apk aligned.apk

# 3) وقّع
apksigner sign --ks signing/salwa-release.jks --ks-key-alias salwa \
  --ks-pass file:signing/storepass.txt --key-pass "pass:$(cat signing/storepass.txt)" \
  --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true \
  --out SalwaMovies-<رقم>.apk aligned.apk

# 4) اتأكد
apksigner verify --print-certs SalwaMovies-<رقم>.apk
```

وبعد كده ارفع `SalwaMovies-<رقم>.apk` و`SalwaMovies-<اسم النسخة>.apk` على release `salwa-movies-latest`، وحدّث `SalwaMovies.apk` وسطر أندرويد في `index.html`.
