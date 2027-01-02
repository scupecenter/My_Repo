# 2026-12-11 — Stage gates + decision rights + maturity ladder (PMO-03)

Stage gates for projects and sites, with decision rights and a maturity ladder.

- Five stage gates (idea, business case, plan, execution, closure) with entry and exit evidence.
  One documented decision per gate — go, kill, hold or recycle — moves a project or a site, and
  the latest decision per gate is the state.
- Decision rights read the live PMO type setting: System Admins always decide; a gate with an
  attached quorum policy is decided by its voters through the existing quorum engine (votes are
  scoped to the gate, so approval never carries to another gate); under Strategic the portfolio
  gates stay with System Admins; under Supportive the linked goal owner decides, or a settings
  admin, and exit evidence is guidance; under Controlling a settings admin approves, compliance
  evidence is mandatory and a passed gate is locked; under Directive a settings admin decides and
  manages directly and may hold or recycle a passed gate to reopen it. Every feature and setting
  stays available in every type, and switching the type loses nothing.
- A recorded gate decision is delivered through the unified notification engine to the System
  Admins, the linked goal owner and the attached quorum voters, except the decider.
- Decisions may link an existing goal (OKRs) and the state carries its health. The maturity
  ladder runs 1–5 with an editable target (default 3).
- Settings > Workflow > Advanced operations shows the live type (read-only), the maturity target,
  the gates and the ladder.
- Architecture P4/P5: stage-gate `go` decisions consume the #3865 governance-limit doors (guarded, OFF by default) and emit `gate_decided` to the #3471 orchestration intake with a canonical occurrence key.
