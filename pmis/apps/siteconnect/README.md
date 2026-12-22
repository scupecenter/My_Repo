# SiteConnect mobile shell

One mobile container, two shells: this SiteConnect shell and the
connectmobile library, with the Capacitor wrap of the web app as the
installed-app shell. Mobile carries no PMO surface.

Both shells are NodeNext ESM (`"module": "NodeNext"`,
`"moduleResolution": "NodeNext"` in tsconfig), so relative imports spell the
emitted `.js` name while the source on disk is `.ts` — for example
`./settings.js` resolves to `settings.ts` at build time and to the emitted
`settings.js` at run time. Do not rewrite these to `.ts`: NodeNext requires
the `.js` spelling. The medium architecture gate
(`pmis/tools/quality/check-medium-architecture.mjs`, C4-20261215-14) checks
that every `.js` import has its `.ts` source and that the tsconfig stays
NodeNext.
