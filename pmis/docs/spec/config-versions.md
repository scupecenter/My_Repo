# Config versions: one draft, publish and restore contract (U-11)

Migration 3952, contract 0.15.3952. Builds on the existing pieces (settings-change-preview, config diff, the If-Match versions of Settings); it does not replace them.

## Problem
Versions live in many places with many shapes: register record versions, document type versions and drafts, template versions, saved view versions, workflow versions with archive and restore, DLP versions, field set versions, baselines, user and site drafts. Each has its own restore flow. A new configurable thing has nowhere to keep versions.

## What exists already (not moved, not changed)
All the typed version tables above. They keep their screens, their audit and their rules. Typed tables are not migrated into the new one.

## Added
- Table `public.config_versions(id, kind, key, version, state, payload jsonb, reason, created_by, created_at, published_at)`. state is draft, published or archived. Per (kind, key): versions count up from 1; at most one draft and one published. kind is lowercase letters, digits, dots, underscores; key is letters, digits and `. _ : -`. payload is a JSON object of at most 1 MB.
- Rules (database): a draft can be replaced; publishing archives the previous published version; a published version is never edited and can only become archived; an archived one is final; nothing is deleted. RLS on with no policy; the app role has no grant; reached only through the doors.
- Doors (SECURITY DEFINER, owner `pmis_definer`): `admin_config_version_draft`, `admin_config_version_publish`, `admin_config_version_discard`, `admin_config_version_restore` (System Admin or an all-regions `admin.settings` delegate, reason required, audited, If-Match on the head version; stale is 412, missing is 428); reads `config_version_catalogue`, `config_version_list`, `config_version_get` (admin.settings).
- Routes under `/settings/config-versions`: catalogue, versions of a key, one version, path-level diff, and the four writes.
- Web: the shared `ConfigVersionsPanel` (kind and key props) that any screen owning a new configuration kind mounts, and Settings, Data, Config versions (admin only) which lists the keys and opens the panel.
- Data reset: KEEP (configuration, like alert_rules); row in `docs/ops/data-reset.md`.

## Not added
No kind is created by this change: each owner screen picks its kind name when it first saves a draft. No role, no permission key, no setting key.

## Checks
API DB test `config-versions.test.ts` (including the diff function); web test `ConfigVersionsPage.test.tsx`; route lists in `mocks/realApi.ts` and `localSignIn.test.tsx`.
