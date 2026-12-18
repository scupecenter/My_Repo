# IBM Plex font weights

Carbon type: IBM Plex Sans (one variable Latin file, weights 400-700) and IBM Plex Sans Arabic (400 regular, 600 semibold, 700 bold), bundled locally in `apps/web/src/assets/fonts` and declared in `apps/web/src/styles/fonts.css`. The utility classes `font-medium` (500) and `font-semibold` (600) map to 400 and 600 in the Tailwind 4 CSS-first theme in `apps/web/src/styles/index.css` (`--font-weight-medium` / `--font-weight-semibold`), so Arabic and Latin draw with real Carbon faces and nothing is synthesized.
