# Spec: sidebar naming and sub-headings (display only)

- Headings renamed: Registers & Logs becomes Register, Logs & monitoring becomes Monitoring, Work becomes My Work; the My Work screen becomes My Task; Change Control, Issue, Vehicle Dispatch, QC, Contractors & Vendors renamed; one distinct icon per entry.
- Default sub-headings only: Register (Delivery, QC & HSE, Governance, Resource, Custom), Monitoring (Activity, Security, System), My Work (Team). A screen not listed stays directly under its heading.
- Display only: keys, routes, data and rights unchanged. A saved layout keeps its structure; a heading still carrying its former default name shows the new one (`LEGACY_NAMES` map in `lib/navLayout.ts`).
- i18n en/ar updated; tests updated for the new names.
