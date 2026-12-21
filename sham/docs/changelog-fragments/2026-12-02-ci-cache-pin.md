## 2026-12-02 (S-5): Completing the pinning of CI actions
**Security**
- Pinning the last three actions that were still by tag (actions/cache, actions/checkout and actions/setup-node in the Playwright and RLS-check jobs) by commit fingerprint (SHA), so every `uses:` in the workflows is now pinned by commit as the supply-chain guide describes.
