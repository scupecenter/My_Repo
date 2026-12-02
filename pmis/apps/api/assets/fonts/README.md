# Fonts for the photo stamp (N-132)

`NotoSansArabic-Bold.ttf` is Noto Sans Arabic (Copyright 2022 The Noto Project Authors, https://github.com/notofonts/arabic), licensed under the SIL Open Font License 1.1 (https://openfontlicense.org). It is bundled so the Arabic site name on a stamped photo is shaped and drawn the same on every server, whatever fonts the server has. The photo stamp (`src/media/photo-stamp.ts`) points fontconfig at this folder; when the folder is missing the stamp falls back to the server's own fonts.
