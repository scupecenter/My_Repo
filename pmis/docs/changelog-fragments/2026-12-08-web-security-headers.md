## 2026-12-08: Security headers on web responses (CSP, X-Frame-Options and nosniff)
**Security.** The development and preview servers send the three headers on every response, and the built bundle carries a CSP policy inside index.html literally matching the production nginx policy so the two do not intersect into a narrowing that breaks pages. No migration, contract or visible behaviour change.

- Tightening: blob: was removed from worker-src in the CSP policy (the meta and the installer nginx policy together) because there is no web worker in the application; blob: remained in img-src, frame-src and media-src only because image preview, PDF files in a frame and recorded video clips work with blob addresses (audit 2026-12-08).
