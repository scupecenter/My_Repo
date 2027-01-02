# MOB-18 — Real-device acceptance plan (runnable)

Automated tooling lives in `apps/connectmobile/src/device-acceptance.ts`
(matrix generation, run-sheet CSV, signed-result scoring gate) and is
exercised by `apps/connectmobile/src/ai-mobile.test.ts`.

Run the automated part:

```bash
cd pmis/apps/connectmobile
npm test   # tsc -p tsconfig.test.json && node --test dist-test/*.test.js
```

Generate the physical run sheet from the compiled module:

```bash
node -e "import('./dist-test/device-acceptance.js').then(m=>process.stdout.write(m.deviceRunSheetCsv()))" > mob18-run-sheet.csv
```

Physical execution (still outstanding — emulator results never count):
4 reference devices (Android low/mid, iOS low/mid) × 14 dimensions
(RTL, LTR, slow 3G, offline-then-sync, field-noise voice, camera QC, GPS,
microphone dictation, battery/heat, 200% font scaling, screen reader,
Ask bottom-sheet occlusion, approval Diff visibility, quiet-hours
notification). Each case needs outcome + signer + evidence reference;
`deviceAcceptanceGate(results)` accepts only when every case passes on a
real device with a signed result.
