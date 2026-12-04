# Shell main area padding on phones

Audit of fixed widths at 390px (source scan of w-[Npx], min-w-[Npx], inline widths, panel widths): all remaining fixed widths are inside scroll boxes (timeline, pipeline, week cycle, GoalsSettings and Dashboard tables) or are clamped with `max-w-full` (notification panel, drawer frame, dialogs). The one broad gap: the main area of every screen had `p-6` (24px each side, 342px of 390px left).

Change: `p-3 md:p-6` in Shell.tsx (12px on a phone, unchanged from 768px). Layout only.
