# Third-Party Notices

FarsiSub is licensed under the [MIT License](LICENSE). The extension has no third-party runtime npm dependencies and does not redistribute third-party font binaries or icon packs.

## External APIs and platforms

- **Google Gemini API** (`generativelanguage.googleapis.com`) — called directly from the browser using the user's own API key stored locally in `chrome.storage.local`. Usage is governed by Google's Gemini API Terms of Service.
- **YouTube** (`youtube.com`) — content scripts integrate with the YouTube player to read captions and render translated subtitles locally.

## Typography

`src/overlay.css` and `src/popup.css` specify a CSS font fallback stack (`Vazirmatn`, `Vazir`, `IRANSans`, `Tahoma`, `Segoe UI`, `sans-serif`) that uses whichever compatible font is already installed on the user's device. No commercial or third-party font files are bundled in this repository.
