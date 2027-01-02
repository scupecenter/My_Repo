# Proposal: Documents section, automatic document generation, Excel-like grids, and data types

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Owner request 2026-11-14. Status: a proposal approved by default for phased implementation; the owner may change any item.

## What exists today (to build on, not to repeat)
- The Document Library in Settings (`/document-library`): each document defined as data (name, type, placement, mandatory, formats, size, blank template).
- Document slots in tasks, registers and QC, and upload, download, ZIP compression, file naming and placement suggestion (`documents/*`).
- The "generated forms" contract exists in `openapi.yaml` (`/generated-forms` with generate, void and download) but is **not yet implemented** in the API. The approved CW forms are HTML in `design/forms/source/` (DN, RN, PAC and FAC).
- Horizontal (grid) and vertical site views, and templates are regenerated as a new version when fields change.

## 1. Documents section (the centre)
**Main view: an Excel-like grid**
- Rows: sites. Columns: every document slot that accepts files (by stage, register or QC), grouped under stage headings.
- Each cell shows its status with a colour and symbol: missing, uploaded awaiting approval, approved, expired, not required for this site, **ready to generate now**, blocked (with the reason).
- Advanced search: paste a list of Site IDs in one go (line or comma separated), with filtering by region, stage, document type, status, contractor and date. The displayed columns are selectable and saved as a personal view.
- Cell actions: view, download, upload a new version, generate, print, version history.
- Bulk actions: ZIP download for several sites or types, bulk upload relying on file naming (exists), bulk generation, export the grid to Excel.

**Site-specific settings (inside the Documents section)**
- Mark a document as not required for a specific site with a reason, add an extra slot for one site, or move a wrongly uploaded file to its correct slot.

**General settings (in system Settings, Document Library)**
- Create a new document type, set its placement or placements (task, register, QC, site), move it, and change its name, type and conditions.
- The same approved deletion rule: hard delete if no file has ever been uploaded to it, deactivate if a file exists, stating the reason.
- The document also appears in its original place in each register; the central section and the register slots are two faces of one source.

## 2. Automatic document generation (Generate Document)
**The wizard**
1. Choose the document type (only types with an uploaded standard template are shown).
2. Choose one site or several sites (paste Site IDs).
3. Set the date and the extra fields the template asks for (for example the warehouse, order numbers).
4. **Readiness check for each site**: are the preceding tasks for this document complete, with no blocker (such as an open CW snag preventing PAC, or DLP not yet ended before FAC)? A site that is not ready is shown with its reason and nothing is generated for it.
5. Preview the document filled automatically from the site data, the warehouse and the responsibility matrix, highlighting any missing field.
6. Issue: a serial number that is never reused, a QR code that leads back to the record, and a saved copy of the template version used.

**Formats**: PDF by default (for printing and stamping), Word when the uploaded template is Word, and Excel for item tables. Bulk generation produces a ZIP file.

**After issue**: print, sign and stamp, then upload the signed copy into the same slot, where it enters L1 then L2 approval. A wrong document is voided with a reason and reissued under a new number. Every generation, void and download is logged.

**Templates**: the admin uploads the template (HTML now, Word in a later phase) and links each slot in it to a site-data field through a linking editor that picks from the field list, **including newly added columns**. No code is needed when adding a new template such as TE DN.

## 3. Data types when adding a column (answer to the dropdown question)
Yes, and it is built into the "Add column" dialog itself (request [#132](https://github.com/scupecenter/My_Repo/pull/132)): on creation you choose the data type:
short text, long text, number, currency amount, percentage, date, date and time, yes/no, **dropdown** (single choice), multi-choice list, employee, several employees, site, external party, warehouse item, email or phone, link, **document** (creates a document slot in the Library automatically), and a read-only calculated field.
- When choosing "list" you pick an existing list or create a new list and its values from the same dialog, and the values stay editable later.
- Conditions can be added: mandatory, minimum and maximum, pattern, default value.

## 4. Improving the horizontal view (grids)
One unified grid component used in Sites, registers and the Documents section:
- A calm, comfortable header row colour, fixed while scrolling, alternating row shading, and row highlighting on hover.
- Columns expand automatically to fit the text (with a minimum and maximum), width is changed by dragging and saved per user.
- The first columns are pinned (Site ID and name), display density (comfortable or compact), and colours suitable for dark mode and RTL direction.

## 5. Managing columns from inside the grid itself
When opening a part (for example Acquisition) its data appears as a grid with all columns, and from any column header:
- Add a column before or after it, drag and move the column, rename it, delete it (by the rule), hide it.
- **The distinction**: hiding and personal ordering are for the user only; addition, deletion and general ordering are for the admin and reflect on everyone and on the templates.
- Columns linked to workflow tasks open, from their header, the task links and its dependencies in the workflow editor.

## 6. Updating templates automatically
- Any column addition, edit or deletion raises the field version number and regenerates the templates immediately (partly exists; to be completed for all registers).
- **Greater upload flexibility (a proposed change to the current rule)**: instead of rejecting a template of an old version, it is accepted if its columns can be matched by their hidden codes: deleted columns are ignored with a warning, new ones stay empty, and it is rejected only if a column's meaning changed (its type changed). The user sees a summary before confirming.

## Implementation plan (small sequential pull requests)
| Order | Request | Content |
|---|---|---|
| 1 | Fix main | The two date-related tests (invitations, holiday reminder Q84) |
| 2 | [#132](https://github.com/scupecenter/My_Repo/pull/132) | Column management, data types and lists, management from the grid header, template updating and flexible upload |
| 3 | Unified grid | Improving the horizontal view for Sites and registers (interface only) |
| 4 | Documents section | The central grid, search by several Site IDs, bulk actions, site settings, document placements in Settings |
| 5 | Generation engine | Implementing `/generated-forms`: rendering with Chromium, linking, readiness, numbering, QR, voiding, and the wizard |
| 6 | Generation expansion | Word templates, bulk generation, TE forms |
| 7 | The two #131 gaps | Identifying the task that closes the milestone, and gate conditions by dates |

The numbers (migration, CHANGELOG, contract) are reserved for each request when it starts, to avoid conflicts. Each request keeps its progress in a "## Progress" list in its description.

## Default decisions (the owner may change them)
1. An old template is accepted by matching instead of being rejected (item 6).
2. Hiding is personal; addition, deletion and general ordering are for the admin (item 5).
3. Template format is HTML now and Word later; output is PDF, Word and Excel.
