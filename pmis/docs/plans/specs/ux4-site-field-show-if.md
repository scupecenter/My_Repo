# UX-4: show-if rule on site custom fields

Scope: the site custom-field form (`SiteFields`). The register record form, grid cell and bulk dialog already read the rule from `register_fields.show_if` (migration 1002).

Rule: the same object as 1002, without `states` (a site has no record states). Parts: `when` (up to 10 conditions on other active site custom fields: eq, ne, in, filled, empty) and `roles` (role codes of the viewer). All parts present must hold. A required field has no rule.

Storage: `field_definitions.show_if jsonb`, NULL = always shown. Writer: `admin_field_show_if_set(id, rule, reason, version)`, SECURITY DEFINER, same admin check as `admin_save_field` (`site_master_col_can_admin`), reason required, If-Match optional, audited as `custom_field_show_if` with before and after. Site fields only.

API: `PUT /custom-fields/{id}/show-if` (contract 0.15.4842). `GET /sites/{id}` returns `id` and `show_if` on each `custom_fields` item.

UI: `SiteFields` hides a field whose rule does not hold. Admins see a "Show-if rules" list of every field (hidden ones included) with an edit dialog built on `ShowIfEditor` (states hidden).

Display only: the server never reads the rule for validation, rights, saving or export. Hidden fields are not protected and no value is cleared. No new permission key, role or table.

Site master form (`SiteAdminEdit`, the admin override editor): it lists the same site custom fields, so it applies the same rule (hidden fields are not drawn; their values are left as they are and never sent). Its fixed identity columns (name, address, region, cluster, scenario) have no rule: they are not custom fields and are always shown.
