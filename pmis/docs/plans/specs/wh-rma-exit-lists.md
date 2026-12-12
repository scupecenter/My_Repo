# Supplier-return statuses and quarantine-exit kinds as critical lists (audit B2)

Problem: the supplier-return (RMA) statuses and the quarantine-exit kinds were fixed in code: the database CHECKs
(0412 `supplier_returns.status`, 0066 `wh_movements.exit_kind`), the API zod enums (warehouse.service,
warehouse-config.service) and the web pickers (`EXIT_KINDS` in Warehouse.tsx, the status filter in
WarehouseLogistics.tsx). A label change meant a code change.

Design (the SiteStatus pattern of 0849, nothing new to maintain):
- Two critical lists in Settings > Registers > Lists: `WhSupplierReturnStatus` (sent, replaced, credited, rejected,
  closed) and `WhQuarantineExitKind` (repaired, written_off, returned_to_supplier). The codes and the active flag are
  fixed by 0849's `fixed_codes_list_guard` (extended): the codes drive the RMA state machine (0412) and the
  quarantine-exit posting (0066). Labels, order and colour are managed in the screen.
- The CHECKs stay: they enforce exactly the fixed codes, so the database and the list cannot drift apart. The API
  enums stay for the same reason (they are the fixed set).
- Web: the exit-kind select and the RMA status filter read the list through `useFixedListCodes`, with the old
  hard-coded row as the fallback until the catalogue loads (the same shape as Sites and SiteStatus).

Not changed: grants, RLS, who may post a return or an exit, the posting logic, the state machine, labels in i18n
(they mirror the seeded labels and stay the fallback).
