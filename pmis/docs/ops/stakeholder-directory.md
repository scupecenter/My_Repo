# Stakeholder Directory register (G-9, migration 1134)

One directory of the outside parties of the project (electricity, municipality, security, aviation, regulator and others) with the contact person, phone and email. Permits & HSE and the Issue Log link to it. The categories are a list in Settings.

- Key and module: `stakeholder_directory`. Two approval levels, several records per site. Template: `TPL-STAKEHOLDER-DIRECTORY`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`stakeholder_directory`) in `data_reset_parts()`.
- Rollout: Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Links added to existing registers: Permits & HSE and Issue Log each get a Stakeholder field (register_fields rows, additive) and a declared link to this directory. Not applied: Acquisition keeps its own landlord contacts (personal data) and is not merged. No permission change: no grant seeded, Matrix row empty. No security settings touched.
