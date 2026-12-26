- O&M PR 2/8 (999721): Site Hub hierarchy (parent/root/node_class/customer to
  external parties of type customer) and the append-only custody ledger keyed
  by site + discipline with contract-owner and operational-custody axes and
  latest-state reads, `om.*` settings off by default, O&M role seeds with
  admin/break-glass escalation guards, FORCE RLS, API/Web/OpenAPI wiring at
  `/om/custody` and `/settings/om`; project_id unchanged, no parallel table,
  AI proposal-only (can_execute=false).
