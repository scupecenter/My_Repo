# Ask modes surface — PLATREV-20261213-06/07/10/11

Server doors already exist (`AskService.extension`, settings-gated, off by
default, RLS + citations server-side). This carrier adds the missing
operational surface and client wiring:

- `useAskExtension` client hook (`api/ask.ts`) — one door, no parallel path.
- `AskModesPanel` rendered inside the Ask panel: multi-step (06) shows the
  plan before execution, executes step by step, surfaces the checkpoint and
  resume, and write steps stay `awaiting_confirmation` until confirmed;
  compare (07) aligns 2+ items and shows server-computed deltas plus the
  markdown export when allowed; saved/shared (10) lists, opens (permission
  re-checked at open server-side, no snapshot leak), bookmarks, shares to
  named users/groups and revokes; research (11) shows the plan and the cited
  dossier with contradictions, gaps/limits and sources, external sources only
  when settings allow egress.
- Tests: `AskModesPanel.test.tsx` (mode tabs, action payloads, plan render).

Remaining: operational acceptance on merged main (role/membership/surface);
internal share currently also requires the external-share switch server-side
— relaxing that gate belongs to the Ask carrier, not this surface.
