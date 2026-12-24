# فارسی‌ساب (FarsiSub)

[![CI](https://github.com/rezamxs/farsisub/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/rezamxs/farsisub/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/rezamxs/farsisub?sort=semver)](https://github.com/rezamxs/farsisub/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

افزونهٔ Chrome و Firefox که زیرنویس انگلیسی ویدیوهای یوتیوب را با Gemini به فارسی ترجمه می‌کند و هم‌زمان با صدای ویدیو نشان می‌دهد.

<p dir="ltr"><em>FarsiSub translates English YouTube captions into natural Persian with the Gemini API and shows them in sync with the video — for Chrome, Edge, Brave, and Firefox.</em></p>

![زیرنویس فارسی در سه حالت شیشه‌ای، تیره و بدون کادر همراه با پنل تنظیمات فارسی‌ساب](docs/images/subtitle-styles.gif)

*در این پخش‌کنندهٔ آزمایشی، یک زیرنویس نمونه را با سه پس‌زمینهٔ شیشه‌ای، تیره و بدون کادر می‌بینید.*

## چه کار می‌کند

- زیرنویس انگلیسی خود یوتیوب (دستی یا خودکار) را می‌گیرد و تکه‌های به‌هم‌ریخته‌اش را به جمله‌های خوانا تبدیل می‌کند.
- جمله‌ها را دسته‌ای و همراه با چند خط قبلی به Gemini می‌فرستد تا ترجمه روان و طبیعی باشد، اما هر خط سرِ همان ثانیهٔ خودش نمایش داده شود.
- اول چند خطِ همان لحظه را ترجمه می‌کند تا زیرنویس زود بیاید، بعد بخش‌های جلوتر را از قبل آماده می‌کند.
- با جلو و عقب زدن ویدیو، درخواست‌های قدیمی لغو می‌شوند و همان نقطهٔ جدید اول ترجمه می‌شود.
- **حالت دستی و کنترل مصرف توکن:** به‌صورت پیش‌فرض هر ویدیویی را که باز کنید خودکار ترجمه نمی‌کند؛ فقط هر وقت خودتان روی دکمهٔ **«فا»** در پلیر یوتیوب (یا **«شروع ترجمه»** در پاپ‌آپ) بزنید ترجمه می‌شود. در صورت تمایل می‌توانید گزینهٔ «ترجمهٔ خودکار ویدیوها» را در پاپ‌آپ روشن کنید.
- **ویدیوهای بدون زیرنویس (حالت شنیداری Gemini):** اگر ویدیوی عمومی یوتیوب هیچ زیرنویس انگلیسی نداشته باشد، با یک کلیک روی «تولید زیرنویس از صدا (Gemini)» صدای ویدیو در بازه‌های ۴۵ثانیه‌ای پردازش، به فارسی ترجمه و در کش ذخیره می‌شود.
- ترجمه‌ها در حافظهٔ مرورگر (`IndexedDB`) ذخیره می‌شوند؛ تماشای دوباره هزینه و تأخیر ندارد.
- دکمهٔ «فا» روی پلیر یوتیوب برای روشن و خاموش کردن سریع.
- سه سبک نمایش (شیشه‌ای، تیره، بدون کادر) و سه اندازهٔ قلم، با پیش‌نمایش زنده در پنجرهٔ افزونه.

## نصب

### کروم، اج و بریو (Chrome / Edge / Brave)

1. از بخش [Releases](https://github.com/rezamxs/farsisub/releases) فایل `farsisub-v1.2.0-chrome.zip` را دانلود و از حالت فشرده خارج کنید (یا مخزن را `clone` کنید).
2. به `chrome://extensions` بروید و **Developer mode** را روشن کنید.
3. **Load unpacked** را بزنید و پوشهٔ حاوی `manifest.json` را انتخاب کنید.

### فایرفاکس (Firefox 128+)

1. از بخش [Releases](https://github.com/rezamxs/farsisub/releases) فایل `farsisub-v1.2.0-firefox.xpi` را دانلود کنید.
2. در فایرفاکس وارد `about:debugging#/runtime/this-firefox` شوید.
3. روی **Load Temporary Add-on...** بزنید و فایل `farsisub-v1.2.0-firefox.xpi` را انتخاب کنید.
   - *(برای نصب دائمی در نسخهٔ عادی فایرفاکس بدون نیاز به بارگذاری موقت، فایل `.xpi` باید در [addons.mozilla.org](https://addons.mozilla.org/developers/) امضا شود؛ در Firefox Developer Edition / Nightly با تنظیم `xpinstall.signatures.required = false` مستقیم نصب می‌شود.)*

### راه‌اندازی اولیه

1. کلید API را از [Google AI Studio](https://aistudio.google.com/apikey) بسازید.
2. روی آیکون فارسی‌ساب بزنید، کلید را وارد کنید و **تست اتصال** را بزنید.
3. یک ویدیوی انگلیسی در یوتیوب باز کنید. اگر تب از قبل باز بود، یک‌بار `F5` بزنید.

## مدل ترجمه

پیش‌فرض `gemini-3.8-flash` است. دکمهٔ «یافتن مدل‌های فعال» فهرست مدل‌هایی را که کلید شما واقعاً به آن‌ها دسترسی دارد از Gemini می‌گیرد. اگر مدلی شلوغ باشد (`503`) یا پیدا نشود (`404`)، تست اتصال خودش سراغ مدل‌های دیگرِ همان فهرست می‌رود.

برای سرعت بیشتر، «فکرکردن» مدل (`thinkingConfig`) در حداقل مقدار مجاز هر مدل تنظیم شده است.

## حریم خصوصی

- کلید API فقط در `chrome.storage.local` همین مرورگر ذخیره می‌شود و فقط به `generativelanguage.googleapis.com` فرستاده می‌شود.
- تنها چیزی که برای ترجمه ارسال می‌شود متن زیرنویس انگلیسی است. هیچ سرور واسطی در کار نیست.

## محدودیت‌ها

- حالت شنیداری (تولید زیرنویس از صدا برای ویدیوهای بدون زیرنویس) فقط روی ویدیوهای **عمومی (Public)** یوتیوب کار می‌کند و در پلن رایگان Gemini محدودیت حدود ۸ ساعت ویدیو در روز دارد.
- اگر یوتیوب ساختار داخلی پلیرش را تغییر دهد، ممکن است گرفتن زیرنویس به اصلاح نیاز پیدا کند. در این حالت یک‌بار دکمهٔ `CC` یوتیوب را خاموش و روشن کنید.
- مصرف API به حساب Gemini خودتان است.

## توسعه

ساختار پروژه بدون مرحلهٔ build است و وابستگی خارجی ندارد.

```text
manifest.json          پیکربندی Manifest V3 (Chrome)
scripts/package.mjs    ساخت بستهٔ انتشار Chrome (.zip) و Firefox (.xpi)
src/page-hook.js       گرفتن زیرنویس از درخواست‌های خود یوتیوب (MAIN world)
src/content.js         هم‌گام‌سازی با ویدیو و لایهٔ زیرنویس فارسی
src/background.js      سرویس‌ورکر / اسکریپت پس‌زمینه: تماس با Gemini، کش، لغو درخواست‌ها
src/core/subtitles.js  پارس json3 / XML / WebVTT و جست‌وجوی زمانی
src/core/scheduler.js  صف‌بندی دسته‌های ترجمه
src/core/translator.js کلاینت Gemini REST API
src/popup.*            پنجرهٔ تنظیمات
tests/core.test.mjs    تست‌های واحد
```

اجرای تست‌ها و ساخت فایل‌های انتشار (Node.js 20 یا بالاتر):

```bash
node --test tests/core.test.mjs
node scripts/package.mjs
```

## مجوز

[MIT](LICENSE)
