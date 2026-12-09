# E2 setting-change preview, and search coverage of company contacts and documents (contract 0.15.9541)

Batch 5 (`docs/plans/2026-11-28-companies-report-center-automation.md`): addition E2 "preview of what a setting change does" (settings UI) and the gap-review item "search coverage for risks, issues, invoices, sub-tasks and company contacts and documents". No migration: the search uses the existing `search_norm` in line, as the warehouse items group does. Additive and read only; no table, grant, role or permission change.

Carried by earlier work, not in this pull request: risks, issues and invoices already have their own search groups; the link-aware search results (E7) are the `linked` group; sub-tasks come with their own pull request (#586, not merged) and join the search there.

## E2: preview of what a setting change does

`SettingChangePreview` (`apps/web/src/pages/settings/SettingChangePreview.tsx`): a settings screen passes the value as saved and the value about to be saved, and the panel lists the fields that change (`path: old -> new`, leaf by leaf, at most 20), the text of "where is this used" (E1, `settingsWhereUsed.ts`: the screens, reports and rules the change touches), and when the change takes effect (a small note map for the sections whose effect is not immediate, such as the nightly schedules; the default is "as soon as it is saved"). Nothing renders while the draft equals the saved value. Read only, it saves nothing.

Wired as the pattern on two screens: the dashboard curve source (Settings > Screens > Dashboard) and the contractor performance thresholds (Settings > Registers > Contractors). Other settings screens adopt the panel by passing their saved and draft values.

## Search coverage: company contacts and company documents

`GET /search` gains the groups `company_contacts` and `company_documents` (contract `SearchType`, web `SearchType` and `SEARCH_GROUP_ORDER`, palette labels in English and Arabic). Both need the same Companies view right as the `contractors` group; companies are global, so no region check. Row-level security applies beneath.

- `company_contacts`: the active contacts (K3, table `company_contacts` of 0744) of an active company, matched by name, role, phone and email (`search_norm`, exact substring; no trigram index, so no fuzzy fallback). Title the contact name, subtitle the company and role; the hit opens the Records tab of the company page (`/companies/{party_id}?tab=records`).
- `company_documents`: the active documents (table `company_documents`) of an active company, matched by title, document number, the document type label (English and Arabic) and notes. Title the document title or its type label, plus the number; subtitle the company; the hit opens the same Records tab.

## Tests

- API `test/search.test.ts`: a company contact found by its word and a company document by its number, in their own groups, opening the Records tab; a caller without the Companies right gets neither group.
- Web `pages/settings/settingChangePreview.test.tsx`: `diffEntries` (nested diff, the cap, the one-line value format) and the panel (rows, where-used text, when note; nothing while unchanged).
- Web `components/CommandPalette.test.tsx`: the two new groups listed in the palette from the mock.
