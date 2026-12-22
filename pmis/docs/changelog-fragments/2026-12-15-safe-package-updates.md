## 2026-12-15: Safe package updates (18 packages) — API, web and lint tools
- API (8): `@aws-sdk/client-s3` to 3.1190.0, the three NestJS packages (`@nestjs/common`, `@nestjs/core` and `@nestjs/platform-express`) to 12.7.0, `@simplewebauthn/server` to 14.2.1, `argon2` to 0.45.3, `@swc/core` to 1.16.31, and `tsx` to 4.23.16.
- Web (8): `i18next` to 27.2.13, `lucide-react` to 1.92.0, `@playwright/test` to 1.66.0, `jsdom` to 31.3.0, `vite` to 8.4.4, `@testing-library/user-event` to 14.6.15, `msw` to 3.0.11, and `postcss` to 8.5.35.
- Tools (2, in API and web together): `eslint` to 10.17.0 and `typescript-eslint` to 8.76.0.
- Safe minor/patch updates only, with `package-lock.json` regenerated in both apps; no breaking major upgrade in this request, and breaking upgrades each come in their own carrier.
- Accompanying fix in the web test setup only: jsdom 31.3 changed the Blob structure so Vitest could no longer read its bytes when creating the download link, so a simple object-URL stub was added in the test setup; browser and production behaviour are unchanged.
