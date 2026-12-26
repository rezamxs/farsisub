# FarsiSub | فارسی‌ساب

[![CI](https://github.com/rezamxs/farsisub/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/rezamxs/farsisub/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/rezamxs/farsisub?sort=semver&style=flat-square&color=087F8C)](https://github.com/rezamxs/farsisub/releases/latest)
[![Release asset downloads](https://img.shields.io/github/downloads/rezamxs/farsisub/total?style=flat-square&label=asset%20downloads&color=4267AC)](https://github.com/rezamxs/farsisub/releases)
[![MIT license](https://img.shields.io/badge/license-MIT-42526A?style=flat-square)](LICENSE)

**Follow English YouTube videos with Persian subtitles.** Click **فا** to start translation for the current video. Automatic translation is optional. You need your own Gemini API key.

<div dir="rtl">

برای دیدن زیرنویس فارسی، روی دکمهٔ **«فا»** در پخش‌کنندهٔ یوتیوب بزنید. ترجمهٔ خودکار اختیاری است و برای استفاده از افزونه به کلید Gemini نیاز دارید.

</div>

[English guide](#english) · [راهنمای فارسی](#persian) · [Download v1.2.0](https://github.com/rezamxs/farsisub/releases/tag/v1.2.0)

![زیرنویس فارسی در سه حالت شیشه‌ای، تیره و بدون کادر همراه با پنل تنظیمات فارسی‌ساب](docs/images/subtitle-styles.gif)

*Sample player showing glass, solid and outline styles.*

*نمای آزمایشی زیرنویس با پس‌زمینهٔ شیشه‌ای، تیره و بدون کادر.*

<a id="english"></a>
## English guide

- **Chrome, Edge or Brave** — Extract the [Chromium ZIP](https://github.com/rezamxs/farsisub/releases/download/v1.2.0/farsisub-v1.2.0-chrome.zip). In the extensions page, enable Developer mode, select **Load unpacked** and choose the folder containing `manifest.json`.
- **Firefox** — Choose the [Firefox XPI](https://github.com/rezamxs/farsisub/releases/download/v1.2.0/farsisub-v1.2.0-firefox.xpi) under **Load Temporary Add-on** at `about:debugging#/runtime/this-firefox`. Repeat after restarting Firefox.

In the extension popup, enter a [Gemini API key](https://aistudio.google.com/apikey), test the connection and reload any open YouTube video. Click **فا** to start.

### How captions stay in sync

```mermaid
flowchart TD
  A["English captions"] --> B["Parse and time cues"]
  B --> C["Prioritize current playback"]
  C --> D["Translate uncached cues"]
  E["Optional public video clips"] --> F["Gemini transcription"]
  D --> G["Persian subtitles"]
  F --> G
  G --> H["Local cache and timed overlay"]
```

The [scheduler](src/core/scheduler.js) requests up to **8 cues** when the next missing line is within eight seconds of playback. It can request **20** when working ahead. The [player script](src/content.js) checks that the video and request generation still match before accepting a result. [Tests](tests/core.test.mjs) cover caption formats, timing and packaging.

### Data and API usage

Caption mode sends English text and preceding context to Gemini. If you choose audio mode for a public video, the extension sends its YouTube URL, clip boundaries in 45-second segments and any preceding Persian lines for context. [Request code](src/core/translator.js) shows the two formats. The key stays in local browser storage between requests. Your Gemini account's limits and charges apply.

<a id="persian"></a>
<div dir="rtl">

## چه کار می‌کند

- زیرنویس انگلیسی خود یوتیوب (دستی یا خودکار) را می‌گیرد و تکه‌های به‌هم‌ریخته‌اش را به جمله‌های خوانا تبدیل می‌کند.
- جمله‌ها را دسته‌ای و همراه با چند خط قبلی به Gemini می‌فرستد تا ترجمه روان و طبیعی باشد، اما هر خط سرِ همان ثانیهٔ خودش نمایش داده شود.
- اول چند خطِ همان لحظه را ترجمه می‌کند تا زیرنویس زود بیاید، بعد بخش‌های جلوتر را از قبل آماده می‌کند.
- با جلو و عقب زدن ویدیو، درخواست‌های قدیمی لغو می‌شوند و همان نقطهٔ جدید اول ترجمه می‌شود.
- **حالت دستی و کنترل مصرف توکن:** به‌صورت پیش‌فرض هر ویدیویی را که باز کنید خودکار ترجمه نمی‌کند؛ فقط هر وقت خودتان روی دکمهٔ **«فا»** در پلیر یوتیوب (یا **«شروع ترجمه»** در پاپ‌آپ) بزنید ترجمه می‌شود. در صورت تمایل می‌توانید گزینهٔ «ترجمهٔ خودکار ویدیوها» را در پاپ‌آپ روشن کنید.
- **ویدیوهای بدون زیرنویس (حالت شنیداری Gemini):** اگر ویدیوی عمومی یوتیوب هیچ زیرنویس انگلیسی نداشته باشد، با یک کلیک روی «تولید زیرنویس از صدا (Gemini)» صدای ویدیو در بازه‌های ۴۵ثانیه‌ای پردازش، به فارسی ترجمه و در کش ذخیره می‌شود.
- ترجمه‌ها در حافظهٔ محلی مرورگر (`IndexedDB`) ذخیره می‌شوند. تا وقتی نسخهٔ ذخیره‌شده موجود و معتبر باشد، افزونه می‌تواند همان ترجمه را دوباره نمایش دهد.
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
   - این روش موقت است و بعد از راه‌اندازی دوبارهٔ مرورگر باید تکرار شود.

### راه‌اندازی اولیه

1. کلید API را از [Google AI Studio](https://aistudio.google.com/apikey) بسازید.
2. روی آیکون فارسی‌ساب بزنید، کلید را وارد کنید و **تست اتصال** را بزنید.
3. یک ویدیوی انگلیسی در یوتیوب باز کنید. اگر تب از قبل باز بود، یک‌بار `F5` بزنید.

## مدل ترجمه

پیش‌فرض `gemini-3.8-flash` است. دکمهٔ «یافتن مدل‌های فعال» فهرست مدل‌هایی را که کلید شما واقعاً به آن‌ها دسترسی دارد از Gemini می‌گیرد. اگر مدلی شلوغ باشد (`503`) یا پیدا نشود (`404`)، تست اتصال خودش سراغ مدل‌های دیگرِ همان فهرست می‌رود.

برای سرعت بیشتر، «فکرکردن» مدل (`thinkingConfig`) در حداقل مقدار مجاز هر مدل تنظیم شده است.

## حریم خصوصی

- کلید API فقط در `chrome.storage.local` همین مرورگر ذخیره می‌شود و فقط به `generativelanguage.googleapis.com` فرستاده می‌شود.
- در حالت ترجمهٔ زیرنویس، افزونه متن انگلیسی و چند خط قبلی را برای حفظ پیوستگی ترجمه به Gemini می‌فرستد.
- اگر «تولید زیرنویس از صدا» را انتخاب کنید، افزونه لینک عمومی ویدیو، زمان شروع و پایان هر بخش و در صورت وجود چند خط فارسی قبلی را هم برای Gemini می‌فرستد. [جزئیات درخواست‌ها](src/core/translator.js)

## محدودیت‌ها

- حالت شنیداری (تولید زیرنویس از صدا برای ویدیوهای بدون زیرنویس) فقط روی ویدیوهای **عمومی (Public)** یوتیوب کار می‌کند و به مدل انتخابی و سهمیهٔ حساب شما بستگی دارد.
- اگر یوتیوب ساختار داخلی پلیرش را تغییر دهد، ممکن است گرفتن زیرنویس به اصلاح نیاز پیدا کند. در این حالت یک‌بار دکمهٔ `CC` یوتیوب را خاموش و روشن کنید.
- مصرف API به حساب Gemini خودتان است.

</div>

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
