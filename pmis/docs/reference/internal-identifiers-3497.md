# Internal identifiers left for #3497 (PR5 #4525, item 330)

External/UI/output names in `pmis/apps/api/src` carry **Workspace** (mail,
workbook creator, ICS, API errors, `x-workspace-*` headers, `workspace_*`
cookies, `app.workspace.connect` bundle id, `WORKSPACE-` license keys,
OData `@workspace.watermark` / `Workspace.Bi`, user-agents, SMTP
`X-Workspace-Kind`). Search proof: `Sham EPM`, `x-sham-`, `sham_session`,
`sham_2fa`, `sham_dev`, `app.sham.connect` in api/src = 0.

What remains below is purely internal and belongs to the #3497 naming
move (server environment family `SHAM_*`, database roles/columns,
savepoints, advisory-lock keys, decorator metadata keys, temp-file
prefixes, the common-password blocklist, the legacy `sham` ui-brand read
value, and the single `SYSTEM_IDENTIFIER` definition read only by the
copyright footer notice). None of it is written to a visible surface.

- `pmis/apps/api/src/ask/ask-model.ts:121` — task: 'sham_ask_query',
- `pmis/apps/api/src/auth/common-passwords.ts:283` — 'sham1234',
- `pmis/apps/api/src/auth/common-passwords.ts:284` — 'sham12345',
- `pmis/apps/api/src/auth/common-passwords.ts:285` — 'sham123456',
- `pmis/apps/api/src/auth/common-passwords.ts:286` — 'sham1234567',
- `pmis/apps/api/src/auth/common-passwords.ts:287` — 'sham12345678',
- `pmis/apps/api/src/auth/common-passwords.ts:288` — 'sham2023',
- `pmis/apps/api/src/auth/common-passwords.ts:289` — 'sham2024',
- `pmis/apps/api/src/auth/common-passwords.ts:290` — 'sham2025',
- `pmis/apps/api/src/auth/common-passwords.ts:291` — 'sham2026',
- `pmis/apps/api/src/auth/common-passwords.ts:292` — 'shamshamsham',
- `pmis/apps/api/src/auth/password-reset.service.ts:108` — await this.db.tx.$executeRaw`SAVEPOINT sham_reset_mail`;
- `pmis/apps/api/src/auth/password-reset.service.ts:117` — await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_reset_mail`;
- `pmis/apps/api/src/auth/password-reset.service.ts:120` — await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_reset_mail`;
- `pmis/apps/api/src/auth/password-reset.service.ts:178` — await this.db.tx.$executeRaw`SAVEPOINT sham_reset_mail`;
- `pmis/apps/api/src/auth/password-reset.service.ts:186` — await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_reset_mail`;
- `pmis/apps/api/src/auth/password-reset.service.ts:188` — await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_reset_mail`;
- `pmis/apps/api/src/cli.ts:16` — * rules (email, employee ID, phone) can be given as environment variables SHAM_EMAIL, SHAM_EMPLOYEE_ID, SHAM_P
- `pmis/apps/api/src/cli.ts:47` — { email: readEnvWithFallback('SHAM_EMAIL', 'PMIS_EMAIL'), employeeId: readEnvWithFallback('SHAM_EMPLOYEE_ID', 
- `pmis/apps/api/src/common/decorators.ts:5` — export const PUBLIC_KEY = 'sham:public';
- `pmis/apps/api/src/common/decorators.ts:6` — export const INCOMPLETE_OK_KEY = 'sham:incomplete_ok';
- `pmis/apps/api/src/common/decorators.ts:7` — export const EXTERNAL_CALL_KEY = 'sham:external_call';
- `pmis/apps/api/src/common/ops-limits.ts:69` — /** The installer and tests may still set SHAM_IMPORT_MAX_ROWS; it is the default for import.max_rows until an
- `pmis/apps/api/src/common/ops-limits.ts:72` — const raw = readEnvWithFallback('SHAM_IMPORT_MAX_ROWS', 'PMIS_IMPORT_MAX_ROWS');
- `pmis/apps/api/src/common/session-context.ts:10` — * key (SHAM_CONTEXT_KEY, hex) over the canonical text of the context and the transaction id, so it is valid in
- `pmis/apps/api/src/common/session-context.ts:51` — /** Called once by DbService with SHAM_CONTEXT_KEY. */
- `pmis/apps/api/src/common/session-context.ts:105` — if (!key) throw new Error('SHAM_CONTEXT_KEY is not configured: the database context cannot be signed');
- `pmis/apps/api/src/common/system-identifier.ts:12` — export const SYSTEM_IDENTIFIER = 'Sham' as const;
- `pmis/apps/api/src/common/system-identifier.ts:29` — * internal identifier family (`SHAM_…`, read with the alternate `PMIS_…`
- `pmis/apps/api/src/config/config.ts:26` — // same key in sham_context_keys and verifies. Generate once: openssl rand -hex 32. Never log it.
- `pmis/apps/api/src/config/config.ts:27` — SHAM_CONTEXT_KEY: z.string().refine((v) => parseContextKey(v) !== null, 'SHAM_CONTEXT_KEY must be 32 bytes as 
- `pmis/apps/api/src/config/config.ts:152` — /** SHAM_CONTEXT_KEY (validated: 64 hex characters). Signs the session context of every transaction (migration
- `pmis/apps/api/src/config/config.ts:269` — if (resolved.SHAM_CONTEXT_KEY === undefined || resolved.SHAM_CONTEXT_KEY === '') {
- `pmis/apps/api/src/config/config.ts:270` — const old = readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY', env);
- `pmis/apps/api/src/config/config.ts:271` — if (old !== undefined) resolved.SHAM_CONTEXT_KEY = old;
- `pmis/apps/api/src/config/config.ts:289` — contextKey: v.SHAM_CONTEXT_KEY.trim(),
- `pmis/apps/api/src/db/db.service.ts:35` — if (!key) throw new Error('SHAM_CONTEXT_KEY is missing or not 64 hex characters');
- `pmis/apps/api/src/db/syslog.service.ts:21` — // migration 0045: sham_app cannot insert into system_log; log_system_write (owner sham_definer) does
- `pmis/apps/api/src/documents/ocr-extract.ts:23` — * SHAM_OCR_LANG_PATH may point at another local directory holding eng.traineddata.gz and ara.traineddata.gz.
- `pmis/apps/api/src/documents/ocr-extract.ts:32` — const langPath = readEnvWithFallback('SHAM_OCR_LANG_PATH', 'PMIS_OCR_LANG_PATH')?.trim() || ocrLangPathDefault
- `pmis/apps/api/src/documents/storage.service.ts:358` — const dir = await fs.mkdtemp(join(tmpdir(), 'sham-dec-'));   // mode 0700, owned by the API user
- `pmis/apps/api/src/documents/storage.service.ts:474` — const tmp = join(tmpdir(), `sham-enc-${randomUUID()}`);
- `pmis/apps/api/src/exports/master-export.service.ts:421` — const tmp = join(tmpdir(), `sham-master-${id}.${pack ? 'zip' : 'xlsx'}`);
- `pmis/apps/api/src/exports/master-export.service.ts:454` — await this.db.tx.$executeRaw`SAVEPOINT sham_schedule_alert`;
- `pmis/apps/api/src/exports/master-export.service.ts:457` — await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_schedule_alert`;
- `pmis/apps/api/src/exports/master-export.service.ts:458` — } catch { await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_schedule_alert`; }
- `pmis/apps/api/src/exports/master-export.service.ts:477` — await this.db.tx.$executeRaw`SAVEPOINT sham_export_mail`;
- `pmis/apps/api/src/exports/master-export.service.ts:483` — await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_export_mail`;
- `pmis/apps/api/src/exports/master-export.service.ts:485` — await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_export_mail`;
- `pmis/apps/api/src/exports/master-export.service.ts:509` — const tmp = join(tmpdir(), `sham-pack-${id}-${k}.xlsx`);
- `pmis/apps/api/src/file-limits/file-limits.service.ts:32` — { key: 'SHAM_IMPORT_MAX_BYTES', ...num('SHAM_IMPORT_MAX_BYTES', 'PMIS_IMPORT_MAX_BYTES', 5 * 1024 * 1024) },
- `pmis/apps/api/src/file-limits/file-limits.service.ts:33` — { key: 'SHAM_IMPORT_MAX_UNCOMPRESSED_BYTES', ...num('SHAM_IMPORT_MAX_UNCOMPRESSED_BYTES', 'PMIS_IMPORT_MAX_UNC
- `pmis/apps/api/src/file-limits/file-limits.service.ts:34` — { key: 'SHAM_IMPORT_MAX_ROWS', value: limit('import.max_rows'), source: readEnvWithFallback('SHAM_IMPORT_MAX_R
- `pmis/apps/api/src/health/health-checks.ts:84` — AND (s LIKE 'workspace.migration_level=%' OR s LIKE 'sham.migration_level=%'
- `pmis/apps/api/src/health/health-checks.ts:87` — (s LIKE 'sham.migration_level=%') DESC LIMIT 1`);
- `pmis/apps/api/src/imports/excel-identity.ts:13` — * Key: SHAM_EXCEL_SIGNING_KEY when the installer sets one; otherwise a key derived with HKDF from the
- `pmis/apps/api/src/imports/excel-identity.ts:14` — * already-required server secret SHAM_CONTEXT_KEY (domain-separated, never the raw key). Rotation:
- `pmis/apps/api/src/imports/excel-identity.ts:15` — * SHAM_EXCEL_SIGNING_OLD_KEYS (comma-separated) are verify-only, and the derived key stays verify-only
- `pmis/apps/api/src/imports/excel-identity.ts:59` — const dedicated = readEnvWithFallback('SHAM_EXCEL_SIGNING_KEY', 'PMIS_EXCEL_SIGNING_KEY');
- `pmis/apps/api/src/imports/excel-identity.ts:79` — const ctx = readEnvWithFallback('SHAM_CONTEXT_KEY', 'PMIS_CONTEXT_KEY');
- `pmis/apps/api/src/imports/excel-identity.ts:83` — throw new Error('No server secret is configured to sign template identities (SHAM_EXCEL_SIGNING_KEY or SHAM_CO
- `pmis/apps/api/src/imports/excel-identity.ts:89` — const old = readEnvWithFallback('SHAM_EXCEL_SIGNING_OLD_KEYS', 'PMIS_EXCEL_SIGNING_OLD_KEYS');
- `pmis/apps/api/src/imports/excel-identity.ts:95` — const dedicated = readEnvWithFallback('SHAM_EXCEL_SIGNING_KEY', 'PMIS_EXCEL_SIGNING_KEY');
- `pmis/apps/api/src/imports/upload.interceptor.ts:21` — /** Setting import.max_rows (Settings > Security > Limits); SHAM_IMPORT_MAX_ROWS is only its default. */
- `pmis/apps/api/src/jobs/job-gate.ts:55` — for (const ch of `sham:single-operation:${code}`) { h ^= ch.codePointAt(0) as number; h = Math.imul(h, 1677761
- `pmis/apps/api/src/mail/outbox-mail.ts:28` — await this.db.tx.$executeRaw`SAVEPOINT sham_mail`;
- `pmis/apps/api/src/mail/outbox-mail.ts:31` — await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_mail`;
- `pmis/apps/api/src/mail/outbox-mail.ts:33` — await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_mail`;
- `pmis/apps/api/src/master-import/master-import.service.ts:357` — d.sham_value AS workspace_value, d.kind, d.reason, d.applicable, d.resolution, d.resolution_note, d.resolved_b
- `pmis/apps/api/src/master-import/master-import.service.ts:495` — d.sham_value AS workspace_value, d.kind, d.reason, d.applicable, d.resolution, d.resolution_note, d.resolved_b
- `pmis/apps/api/src/master-import/master-import.service.ts:518` — d.sham_value AS workspace_value, d.kind, d.reason, d.applicable, d.resolution, d.resolution_note, d.resolved_b
- `pmis/apps/api/src/me/profile.service.ts:203` — * (SECURITY DEFINER, owner sham_identity_owner) that re-checks who acts; the API checks first so the answers a
- `pmis/apps/api/src/me/users.repo.ts:109` — * Columns of the contract's User. local_sign_in and must_change_password come from auth_local_lookup (sham_app
- `pmis/apps/api/src/platform/ui-identity.service.ts:21` — b === 'primer' ? 'carbon' : b === 'sham' ? 'sapphire' : typeof b === 'string' && (UI_BRANDS as readonly string
- `pmis/apps/api/src/pmo-exports/pmo-exports.service.ts:389` — const tmp = join(tmpdir(), `sham-pmo-export-${id}.${scope.export_kind === 'bulk' ? 'zip' : 'bin'}`);
- `pmis/apps/api/src/pmo-exports/pmo-exports.service.ts:435` — await this.db.tx.$executeRaw`SAVEPOINT sham_pmo_export_mail`;
- `pmis/apps/api/src/pmo-exports/pmo-exports.service.ts:441` — await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_pmo_export_mail`;
- `pmis/apps/api/src/pmo-exports/pmo-exports.service.ts:443` — await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_pmo_export_mail`;
- `pmis/apps/api/src/sales-readiness/signed-license.ts:9` — * (9967): SHAM_VENDOR_PUBLIC_KEY_PEM / SHAM_VENDOR_PUBLIC_KEY_PATH, else the embedded
- `pmis/apps/api/src/sales-readiness/signed-license.ts:60` — const inline = env.SHAM_VENDOR_PUBLIC_KEY_PEM?.trim();
- `pmis/apps/api/src/sales-readiness/signed-license.ts:62` — const paths = env.SHAM_VENDOR_PUBLIC_KEY_PATH
- `pmis/apps/api/src/sales-readiness/signed-license.ts:63` — ? [env.SHAM_VENDOR_PUBLIC_KEY_PATH]
- `pmis/apps/api/src/sales-readiness/signed-license.ts:186` — const paths = env.SHAM_INTEGRITY_MANIFEST_PATH
- `pmis/apps/api/src/sales-readiness/signed-license.ts:187` — ? [env.SHAM_INTEGRITY_MANIFEST_PATH]
- `pmis/apps/api/src/scenario/scenario.service.ts:52` — * The database decides every rule; writes go through the audited admin_* functions (owner sham_definer).
- `pmis/apps/api/src/security-completion/security-completion.service.ts:349` — { ref: `sham-pat-verify-${randomBytes(8).toString('hex')}` });
- `pmis/apps/api/src/security/code-integrity.service.ts:83` — /** The installed code root: setting, then SHAM_CODE_ROOT, then the first ancestor holding pmis/tools/install.
- `pmis/apps/api/src/security/code-integrity.service.ts:86` — if (process.env.SHAM_CODE_ROOT) return resolve(process.env.SHAM_CODE_ROOT);
- `pmis/apps/api/src/security/code-integrity.service.ts:101` — process.env.SHAM_INTEGRITY_PUBLIC_KEY ||
- `pmis/apps/api/src/security/code-integrity.service.ts:123` — integrity.manifest_path || process.env.SHAM_INTEGRITY_MANIFEST || join(root, 'pmis', 'integrity-manifest.json'
- `pmis/apps/api/src/security/code-integrity.service.ts:127` — const descriptorPath = process.env.SHAM_UPDATE_DESCRIPTOR;
- `pmis/apps/api/src/security/code-integrity.service.ts:169` — integrity.manifest_path || process.env.SHAM_INTEGRITY_MANIFEST || join(root, 'pmis', 'integrity-manifest.json'
- `pmis/apps/api/src/security/code-integrity.ts:122` — const MANIFEST_FORMAT = 'sham-integrity-manifest/1';
- `pmis/apps/api/src/security/export-lock.ts:9` — const EXPORT_ACTION_KEY = 'sham:export_action';
- `pmis/apps/api/src/settings/data-reset-archive.service.ts:66` — const xlsx = join(tmpdir(), `sham-reset-archive-${archiveId}.xlsx`);
- `pmis/apps/api/src/settings/data-reset-archive.service.ts:67` — const zipPath = join(tmpdir(), `sham-reset-archive-${archiveId}.zip`);
- `pmis/apps/api/src/staff-registry/staff-registry.service.ts:121` — * edit of a row (including hiding a field for one employee). The database decides everything (people_* doors, 
- `pmis/apps/api/src/templates/templates.service.ts:291` — // migration 0045: sham_app writes no log row itself; the ip and the device come from the request context
- `pmis/apps/api/src/users/users.service.ts:509` — await this.db.tx.$executeRaw`SAVEPOINT sham_mfa_mail`;
- `pmis/apps/api/src/users/users.service.ts:512` — await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_mfa_mail`;
- `pmis/apps/api/src/users/users.service.ts:514` — await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_mfa_mail`;
