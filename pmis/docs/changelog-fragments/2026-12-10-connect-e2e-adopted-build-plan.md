## 2026-12-10: Adopting the end-to-end encryption trust-model design and the build plan

**Design adoption:** the owner approved the Connect end-to-end encryption trust-model design and settled all seven questions with the recorded recommendations (recovery code yes, no joiner log, safety numbers for private chats, export from the participant side only, warn not block, E2E calls later, web build integrity later).

**Build plan:** the phased build plan was added (schema and doors, a crypto module per platform, client flows, audit and rotation), with all doors staying off by default.

**Dependency:** the build starts after the re-pinned m1 lands on main; migration numbers are assigned from the Master at build time.
