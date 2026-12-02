# P-08 (re-land of #920) - PDF engine renders Arabic

Status: draft. No migration, no contract change.

The PDF engine (Chromium on the server) must print Arabic text as Arabic, not empty boxes. That needs an Arabic font on the host, and a check that proves the rendered file really carries an embedded Arabic font and Arabic text.

## What it does

- **Installer** (`tools/install/install-chromium.sh`): installs Chromium (or chromium-browser), fontconfig and the Noto font packages (`fonts-noto-core`, `fonts-noto-ui-core`, `fonts-dejavu-core`). `fonts-noto-core` carries Noto Sans Arabic. The script fails loudly when no Arabic font ends up installed.
- **Render test** (`apps/api/test/pdf-arabic.test.ts`, own vitest config `vitest.pdf.mts`): renders an Arabic page through the real engine and inspects the produced PDF (poppler-utils) for an embedded Arabic font and the Arabic text. Runs only when `REQUIRE_PDF_ENGINE=1`, so the normal test suite does not need a browser installed.
- **CI job** (`pdf-engine` in `ci.yml`): installs the engine with the installer script plus poppler-utils, then runs the render test with `REQUIRE_PDF_ENGINE=1` and `PDF_CHROMIUM_NO_SANDBOX=1` on every run.

## Out of scope

- Changes to the PDF endpoints or their payloads.
- Other scripts or languages.
