# Cairo 500/600 weights (N-015)

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

Decision (Ahmed, relayed 2026-11-28): drop `font-medium` or add two font files. Chosen: neither file nor mass edit. About 820 classes use the two weights; the weights are mapped onto the shipped faces (500 to 400, 600 to 700) in the Tailwind config, which is what the browser already drew. Guard: `src/styles/fontWeights.test.ts`. Connections: Identity & themes (text size) is unchanged; no contract, migration or text.

## Done (verified 2026-12-09)

tailwind.config.js maps fontWeight medium->400, semibold->700 with the N-015 comment; src/styles/fontWeights.test.ts
