# Contributing to FarsiSub

Bug reports, caption parser improvements, and pull requests are welcome.

## Local testing and packaging

Requirements: Node.js 20+ (no external dependencies or build step required).

```bash
node --test tests/core.test.mjs
node scripts/package.mjs
```

To test the extension manually:

- **Chrome / Edge / Brave:** open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the repository root.
- **Firefox 128+:** run `node scripts/package.mjs`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `dist/farsisub-v<version>-firefox.xpi`.

## Guidelines

- Never commit a real Gemini API key, `.env` file, or packaged files from `dist/`.
- Add or update unit tests in `tests/core.test.mjs` when changing subtitle parsing, scheduling, translation requests, or packaging.
- Branch from `main` and describe what was tested in your pull request.
