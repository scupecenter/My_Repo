# Spec: the status history line on the company page (K2b, last piece)

Status: built (draft PR). Stacked on the company page (#1556) and the K2b PR (#645), which holds the endpoint.

## What was missing
K2b asks for a status history line. The endpoint `GET /registers/contractor-companies/{id}/status` (migration 0775, in #645) already returns the current status, reason, date and the list of status changes with the approver, read from the approved record versions. Nothing on the company page showed it.

## What this adds (web only)
- `useCompanyStatus` (same code as in #645) and the component `CompanyStatusHistory`: the current status chip (amber for Suspended or Blacklisted, with reason and date) and a table of changes (date, status, reason, approved by), newest first.
- Shown on the Overview tab of `/companies/:id`. Read only; EN and AR (keys `companyStatusHistory.*`); mock handler and the hybrid route-list entry.
- Arabic changelog fragment.

## Not here
No migration, no grant, no permission or setting. Order-value totals on the Orders tab and the warehouse PO display stay as listed in the K2b spec (#645).

## Order of merge
#645 (endpoint and fields) first, then this.
