- PMO bundle J-2 (#3916) merged with current main: the demand, stage-gate,
  automation and finance carriers are consumed in place, the consumer seams
  in migrations 9671-9677 apply in number order on a fresh database, and
  migration 9796 binds the gate-delivery foreign keys and trigger after the
  stage-gates carrier (9795). The automation register/emit doors and the
  maturity assessment door write their rows again; contract/allocation ticks
  journal a skipped reason while their owning carriers are absent.
