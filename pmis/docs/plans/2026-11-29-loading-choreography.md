# MO-2 loading choreography (web only, no migration)

Content-shaped skeletons (`LoadingSkeleton shape` rows, table, cards, form; StandardTable uses the table shape), a thin top progress bar while reads run longer than 150 ms (`NavProgress` in the Shell), a spinner on every button that is busy (`aria-busy` set from the mutation `isPending`, drawn by `styles/motion.css`), and a staggered reveal of the first 10 rows of a StandardTable with 60 rows or fewer (off for larger lists and for grouped tables). Reduced motion (OS or Settings > Screens > Motion) turns all of it still, through the one existing rule.

Applies: Shell (every screen), States.tsx skeleton, StandardTable, and 140 buttons across 68 files that already disabled themselves while pending. Remaining: skeleton shapes in screens that still render their own loading text (follow-up batches with the table conversion); stagger for cards (with MO-5).
Not applied: the Field PWA shell and large virtualised lists (no cost on them).

Follow-up (this stack): the 34 screens and panels that rendered a bare loading paragraph (35 places) now render `LoadingSkeleton` (form shape in Settings pages, rows elsewhere). Kept as text on purpose: the loading text that is a dialog title (`RegisterDrawer`, `TaskDrawer`, read by screen readers as the title) and the inline value in the site map card. A source scan test (`lib/loadingNoBareText.test.ts`) keeps a bare loading paragraph from coming back.
