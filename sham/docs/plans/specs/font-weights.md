# Cairo 500/600 weights (N-015)

Decision (Ahmed, relayed 2026-11-28): drop `font-medium` or add two font files. Chosen: neither file nor mass edit. About 820 classes use the two weights; the weights are mapped onto the shipped faces (500 to 400, 600 to 700) in the Tailwind config, which is what the browser already drew. Guard: `src/styles/fontWeights.test.ts`. Connections: Identity & themes (text size) is unchanged; no contract, migration or text.
