## Names from pasted text (DI-10)

### تعديل
- The data intake review queue parses pasted text into an editable preview before staging: bullets, mail headers, greetings and signatures are dropped (English and Arabic), a comma splits a line only for the site, contractor, stakeholder and risk kinds (a person pasted as "Last, First" stays one name), names are de-duplicated on a normalised form, and the list is capped at the setting `imports.paste_names_max` (10 to 2000, default 500), shown with an over-limit message.
- New setting `imports.paste_names_max` in Settings > Import (`GET`/`PUT /settings/imports/paste-names-max`, contract 0.15.10212, migration 10212): every signed-in user reads, a System Admin or an all-regions delegate of `settings` edit changes it with a reason and If-Match, audited as `imports_paste_names_max_update`. No on/off switch: pasting is an explicit user action.
