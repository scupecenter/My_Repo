# Spec: quick-create lists the registers

- The top-bar + and the command palette (section Create) offer a New form for every register the person can open: in their effective menu and listed by `GET /registers`.
- Recently used registers first (kept in the browser, `pmis.registers.recent`, at most 12), then catalogue order; one `CreateEntry` per register labelled `top.qc_register`.
- Each entry opens `/registers/<key>?record=new`; the page and the server check again on save. Nothing widens access.
- No API, contract or migration change. Tests: `quickCreateRegisters.test.tsx`.
