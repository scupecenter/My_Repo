# M6 — Click-to-call and the call log (migration 2210)

Status: draft PR. Module switch `voip.module`, OFF by default. Mirror: `db/sql/2210_voip_call_logs.sql`.

## What it is

- **Click-to-call**: every number on the Calls page is a link; a phone number dials over `tel:`, a SIP address (`user@pbx` or `sip:…`) over `sip:`.
- **Call log** (`call_logs`): one row per call, manual (from the page) or imported (PBX CDR). Direction, number, time, duration, outcome, an optional link to a site and/or a register record (`register_key` + `record_id` together), and a note. **No auto-delete.** The owner reads their own rows; a System Admin reads all rows. The doors check the new permission key `calls.log` (no grant seeded; a System Admin grants it per role).
- **CDR import**: `POST /integrations/cdr` is public; the PBX posts a bearer token and up to 1000 rows. The token is stored as a SHA-256 hex in the guarded setting `voip.cdr` and is shown once at regeneration (`POST /voip/cdr/token`). The endpoint is **inert while `voip.cdr.enabled` is false** (the default): it answers 409 `cdr_off`. Imported rows dedupe on `(source, external_id)`; a bad row refuses the whole post. Every import is audited (`cdr_import`).

## Settings

- Settings → Calls → Section (System Admin): the module switch, reason + step-up + If-Match, audited `voip_module_update`.
- Settings → Calls → PBX import (System Admin): the webhook switch (a token must exist before it turns on), the token regeneration (reason + step-up, audited `voip_cdr_token_regen`).

## Database

Doors: `voip_module_json`, `admin_set_voip_module`, `voip_cdr_json`, `admin_set_cdr`, `admin_regen_cdr_token`, `call_logs_json`, `call_log_save`, `cdr_import` (all definer-owned, `pmis_app` EXECUTE; `pmis_app` keeps plain SELECT on `call_logs`, RLS: own rows or System Admin). `call_logs` joins the KEEP list of `data_reset_plan` (a reset of operational data does not touch call logs).

## API and web

API `apps/api/src/voip/`: `/voip/module`, `/voip/cdr`, `/voip/cdr/token`, `/voip/calls`, `/integrations/cdr`. The token is generated and hashed in the API (`node:crypto`); the plaintext never reaches the database. Web: `/calls` (log + manual entry + click-to-call) and Settings → Calls; i18n `voip.*` en+ar; mocks `handlers.voip.ts`.
