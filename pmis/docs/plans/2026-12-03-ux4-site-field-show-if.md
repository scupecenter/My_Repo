# Plan: UX-4 site custom-field show-if

1. Migration 4842 (db/sql and Prisma mirror, identical): `field_definitions.show_if`, `admin_field_show_if_set`; EXECUTE to pmis_app only, REVOKE FROM PUBLIC.
2. API: `GET /sites/{id}` custom_fields carry `id` and `show_if`; `PUT /custom-fields/{id}/show-if`.
3. Contract 0.15.4842: path, SiteCustomField fields, version entry.
4. Web: `SiteFields` filter, admin rules list and dialog, `useSetSiteFieldShowIf`, i18n en and ar; `ShowIfEditor` gets `noStates`.
5. Tests: `apps/api/test/site-field-show-if.test.ts`.
6. Docs: spec, this plan, Arabic changelog fragment, HANDOVER row.
Rollout: additive; no rule exists until an admin sets one, so every site form is unchanged.
