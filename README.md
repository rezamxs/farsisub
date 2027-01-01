# FarsiSub | فارسی‌ساب

[![CI](https://github.com/rezamxs/farsisub/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/rezamxs/farsisub/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/rezamxs/farsisub?sort=semver&style=flat-square&color=087F8C)](https://github.com/rezamxs/farsisub/releases/latest)
[![Release asset downloads](https://img.shields.io/github/downloads/rezamxs/farsisub/total?style=flat-square&label=asset%20downloads&color=4267AC)](https://github.com/rezamxs/farsisub/releases)
[![MIT license](https://img.shields.io/badge/license-MIT-42526A?style=flat-square)](LICENSE)

Watch English YouTube videos with Persian subtitles, using your own Gemini API key. Click **فا** on the player whenever you want a video translated; auto-translate is off by default so nothing runs without asking.

<div dir="rtl">

زیرنویس انگلیسی ویدیوهای یوتیوب را با کلید Gemini خودتان به فارسی ترجمه می‌کند. ترجمهٔ خودکار به‌صورت پیش‌فرض خاموش است و هر ویدیویی را فقط وقتی روی دکمهٔ **فا** بزنید ترجمه می‌کند.

</div>

[English guide](#english) · [راهنمای فارسی](#persian) · [Download v1.2.2](https://github.com/rezamxs/farsisub/releases/tag/v1.2.2)

![زیرنویس فارسی در سه حالت شیشه‌ای، تیره و بدون کادر همراه با پنل تنظیمات فارسی‌ساب](docs/images/subtitle-styles.gif)

*Glass, solid, and outline subtitle styles in the player.*

*نمونهٔ نمایش زیرنویس در سه حالت شیشه‌ای، تیره و بدون کادر.*

<a id="english"></a>
## Install and setup

On Chrome, Edge, or Brave, unzip [farsisub-v1.2.2-chrome.zip](https://github.com/rezamxs/farsisub/releases/download/v1.2.2/farsisub-v1.2.2-chrome.zip). Open the extensions page, turn on Developer mode, click **Load unpacked**, and pick the folder with `manifest.json`.

On Firefox 128+, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select [farsisub-v1.2.2-firefox.xpi](https://github.com/rezamxs/farsisub/releases/download/v1.2.2/farsisub-v1.2.2-firefox.xpi). Temporary add-ons clear when Firefox restarts, so you load the file again next time.

After installing, open the popup, paste a [Gemini API key](https://aistudio.google.com/apikey), click **Test connection**, and reload any open YouTube tab. Press **فا** on a video when you want subtitles.

### How syncing works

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

When the next missing line is within eight seconds of playback, the [scheduler](src/core/scheduler.js) asks Gemini for up to 8 cues so subtitles show up fast. Ahead of playback, it batches up to 20 cues at a time with three previous lines for context. In [src/content.js](src/content.js), each reply is checked against the current video ID and request generation before rendering, so jumping around a video never drops stale lines on screen. Unit tests in [tests/core.test.mjs](tests/core.test.mjs) cover caption parsing, timing, and browser packaging.

### What gets sent to Gemini

In caption mode, the extension sends only the English subtitle text and a few prior lines. If a public video has no captions and you click the audio button, it sends the YouTube URL, 45-second start/end offsets, and up to three prior Persian lines for tone. Both payloads live in [src/core/translator.js](src/core/translator.js). Your API key stays in local browser storage and only goes to `generativelanguage.googleapis.com`. Usage counts against your own Gemini quota.

<a id="persian"></a>
<div dir="rtl">

## این افزونه چطور کار می‌کند

زیرنویس انگلیسی خود یوتیوب (چه دستی و چه خودکار) را می‌گیرد، تکه‌های بریده‌شده‌اش را مرتب می‌کند و در دسته‌های کوچک همراه با چند خط قبلی به Gemini می‌فرستد تا جمله فارسی طبیعی دربیاید و همان ثانیهٔ خودش روی تصویر بیفتد.

اول چند خط نزدیک به زمان فعلی ویدیو ترجمه می‌شود تا معطل نشوید، بعد بخش‌های جلوتر از قبل آماده می‌شوند. اگر وسط ویدیو جلو یا عقب بزنید، درخواست‌های قدیمی لغو می‌شوند و اول همان نقطهٔ جدید ترجمه می‌شود. نتیجه در حافظهٔ مرورگر (`IndexedDB`) می‌ماند تا دفعهٔ بعدی دوباره هزینه و انتظار نداشته باشید.

به طور پیش‌فرض هیچ ویدیویی خودکار ترجمه نمی‌شود؛ هر وقت خواستید روی دکمهٔ **فا** در پلیر یوتیوب (یا **شروع ترجمه** در پاپ‌آپ) بزنید، و اگر خواستید همهٔ ویدیوها خودکار ترجمه شوند سوییچ ترجمهٔ خودکار را روشن کنید.

اگر یک ویدیوی عمومی یوتیوب اصلاً زیرنویس انگلیسی نداشته باشد، دکمهٔ **تولید زیرنویس از صدا (Gemini)** ظاهر می‌شود. با زدن آن، صدای ویدیو در بازه‌های ۴۵ثانیه‌ای پردازش و به فارسی ترجمه می‌شود و مثل حالت عادی در کش می‌ماند.

در پنجرهٔ تنظیمات هم می‌توانید اندازهٔ قلم و سه ظاهر شیشه‌ای، تیره و بدون کادر را قبل از پخش امتحان کنید.

## نصب

### کروم، اج و بریو

1. فایل [farsisub-v1.2.2-chrome.zip](https://github.com/rezamxs/farsisub/releases/download/v1.2.2/farsisub-v1.2.2-chrome.zip) را از بخش [Releases](https://github.com/rezamxs/farsisub/releases) دانلود و از حالت فشرده خارج کنید (یا مخزن را `clone` کنید).
2. به `chrome://extensions` بروید و **Developer mode** را روشن کنید.
3. **Load unpacked** را بزنید و پوشه‌ای را که `manifest.json` داخلش هست انتخاب کنید.

### فایرفاکس (نسخه ۱۲۸ به بالا)

1. فایل [farsisub-v1.2.2-firefox.xpi](https://github.com/rezamxs/farsisub/releases/download/v1.2.2/farsisub-v1.2.2-firefox.xpi) را دانلود کنید.
2. وارد `about:debugging#/runtime/this-firefox` شوید.
3. روی **Load Temporary Add-on...** بزنید و همین فایل `.xpi` را انتخاب کنید. این روش موقت است و با بستن و باز کردن فایرفاکس باید تکرار شود.

### تنظیم اولیه

کلید API را از [Google AI Studio](https://aistudio.google.com/apikey) بگیرید، توی پاپ‌آپ افزونه وارد کنید و **تست اتصال** را بزنید. اگر تب یوتیوب از قبل باز بوده یک‌بار `F5` بزنید تا اسکریپت جدید داخلش بارگذاری شود.

## انتخاب مدل

مدل پیش‌فرض `gemini-3.8-flash` است. دکمهٔ **یافتن مدل‌های فعال** دقیقاً مدل‌هایی را می‌آورد که کلید شما به آن‌ها دسترسی دارد. اگر مدلی شلوغ باشد (`503`) یا دیگر وجود نداشته باشد (`404`)، تست اتصال خودش سراغ مدل‌های بعدی همان فهرست می‌رود. برای اینکه جواب سریع‌تر برگردد، `thinkingConfig` روی کمترین مقدار مجاز هر مدل تنظیم شده است.

## حریم خصوصی و محدودیت‌ها

کلید API فقط داخل `chrome.storage.local` مرورگر خودتان می‌ماند و مستقیم به `generativelanguage.googleapis.com` ارسال می‌شود؛ هیچ سرور واسطی وجود ندارد. در حالت زیرنویس فقط متن انگلیسی و چند خط قبلی فرستاده می‌شود. در حالت شنیداری، لینک عمومی ویدیو، بازهٔ زمانی بخش ۴۵ثانیه‌ای و در صورت وجود چند خط فارسی قبلی ارسال می‌شود ([جزئیات درخواست‌ها](src/core/translator.js)).

حالت شنیداری فقط روی ویدیوهای عمومی (Public) یوتیوب کار می‌کند و مصرفش از سهمیهٔ حساب Gemini خودتان کم می‌شود. اگر زمانی ساختار داخلی پلیر یوتیوب عوض شود و گرفتن زیرنویس گیر کند، یک‌بار خاموش و روشن کردن دکمهٔ `CC` خود یوتیوب معمولاً مشکل را حل می‌کند.

</div>

## توسعه

پروژه هیچ مرحلهٔ build یا وابستگی خارجی ندارد.

```text
manifest.json          پیکربندی Manifest V3 (Chrome)
scripts/package.mjs    ساخت بستهٔ Chrome (.zip) و Firefox (.xpi)
src/page-hook.js       گرفتن زیرنویس از درخواست‌های یوتیوب (MAIN world)
src/content.js         هم‌گام‌سازی و نمایش زیرنویس فارسی
src/background.js      ارتباط با Gemini، کش و لغو درخواست‌ها
src/core/subtitles.js  پارس json3 / XML / WebVTT و جست‌وجوی زمانی
src/core/scheduler.js  صف‌بندی دسته‌های ترجمه
src/core/translator.js کلاینت Gemini REST API
src/popup.*            پنجرهٔ تنظیمات
tests/core.test.mjs    تست‌های واحد
```

اجرای تست‌ها و ساخت فایل‌های انتشار (Node.js 20+):

```bash
node --test tests/core.test.mjs
node scripts/package.mjs
```

## مشارکت (Contributing)

گزارش باگ و ارسال Pull Request آزاد است. دستورالعمل تست محلی و ارسال تغییرات در [CONTRIBUTING.md](CONTRIBUTING.md) قرار دارد.

## منابع شخص ثالث (Third-party notices)

جزئیات سرویس‌های بیرونی (Gemini API و یوتیوب) و فونت‌های سیستمی در [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) ثبت شده است. این مخزن هیچ فایل فونت تجاری یا وابستگی runtime خارجی را بازنشر نمی‌کند.

## مجوز

[MIT](LICENSE)
