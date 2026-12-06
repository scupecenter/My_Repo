# Named z-index layers (N-013)

Decision (Ahmed, relayed 2026-11-28): tokens for the 14 z-index values. The 14 values found in the code (3, 5, 10, 20, 30, 40, 50, 55, 60, 70, 75, 80, 90, 100) became named Tailwind tokens with the same numbers; about 170 usages in 70 files were renamed. No visual change. The CSS file `src/styles/index.css` and the inline `zIndex` styles of the wide tables keep their numbers (not Tailwind classes). Guard: a unit test. Connections: none (no screen, setting, right, register or text).
