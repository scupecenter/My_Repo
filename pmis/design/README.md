# Design

Design sources and the offline prototype. Nothing here ships in the app build.

| Path | What it is |
|---|---|
| `tokens.css`, `tokens.json` | Design tokens. The web app keeps its own copy in `apps/web/src/styles/tokens.css`; `npm run sync:tokens` in `apps/web` copies it back here. |
| `screens.md` | Purpose, states and shortcuts of each screen. |
| `screens/` | Screenshots of the app screens (`SHOTS=1 npx playwright test e2e/screenshots.spec.ts` in `apps/web` regenerates them). |
| `previews/` | Preview images from UI review rounds. |
| `PMIS_Workspace_Prototype_v2.html` | The offline prototype (hash routes, EN and AR). Generated; do not edit by hand. |
| `src/` | Sources of the prototype: `build.py` joins `i18n.js`, `core.js`, `people.js`, `flow.js`, `shell.js`, `views*.js`, `main.js` and `app.css` with the fonts in `prototype-v2/` and the sample data, and writes the HTML file above. `ar.py` and `ar_v6.py` hold the Arabic strings. `tests/` has two prototype checks. |
| `prototype-v2/` | Sample data (`data.js`) and the base64 fonts used by `src/build.py`. |
| `forms/` | The CW forms (delivery note, return note and others): see `forms/README.md`. |

The prototype holds synthetic sample data only. It is a design reference; the app code in `apps/` is the source of truth for behavior.
