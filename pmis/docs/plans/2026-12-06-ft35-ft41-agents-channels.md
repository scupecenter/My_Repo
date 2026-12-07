# FT-35 / FT-41: screens for proposal-only agents and chat channels

Stacked on #3320 (`build/collaboration-lane-8060`): that PR carries the server side (switches, agents, proposals, channels, messages, calls). This PR adds only the web side: `api/collab.ts`, Settings tab `collab` (Features, Agents), page `/channels`, the mock handlers, Arabic and English text, the where-used entries and the tests. Reading and holds: `docs/specs/ft35-ft41-agents-channels.md`.

No migration, contract or permission change.
