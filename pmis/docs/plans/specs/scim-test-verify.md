# SCIM test/verify (FT-27 audit gap #4)

Contract 0.15.9628, no migration — the test reuses the SCIM doors of migration 4296
(`ext_setting_for`, `scim_list`) and adds no table, function, grant or setting. Kind code
`scim`. Off by default; a System Admin enables it in Settings > Security > Integrations.
No credentials, tokens or URLs are hardcoded anywhere: the bearer token is an admin-entered
secret stored encrypted in `ext_integration_settings.secret_enc` and never returned (the
test answers `has_secret` / `token_valid` flags only).

## The gap

`requireScim()` (`external-integrations.service.ts`) was the only check on the SCIM bearer
token: an admin who saved a token had no way to know whether it works until the identity
provider tried it. This adds a test/verify action that validates the stored token the way
the public SCIM endpoint does and probes that endpoint, reporting success/failure with a
clear message.

## Endpoint

`POST /settings/integrations/external/scim/test` — System Admin only (a non-admin gets 403
`action_forbidden`: `setting()` proves the integration write right in the database via
`ext_setting_for`). No body, no `reason`, nothing is written, no audit row. Always answers
HTTP 200 (except 401/403) with:

| Field | Type | Notes |
|---|---|---|
| `ok` | boolean | Whether the whole test passed. |
| `code` | `ok` / `scim_disabled` / `secret_missing` / `token_invalid` | Machine-readable outcome. |
| `message` | string | Clear human-readable outcome. |
| `checks.enabled` | boolean | SCIM is on. |
| `checks.has_secret` | boolean | A bearer token is stored (never the token itself). |
| `checks.token_valid` | boolean | The stored token passes the endpoint's bearer check. |
| `checks.endpoint_ok` | boolean | The SCIM List door answered. |
| `users` | integer ≥ 0 | Provisioned SCIM users counted by the probe. |
| `checked_at` | ISO timestamp | When the test ran. |

## How the test validates the token

1. **Configuration** — reads the `scim` setting (`setting('scim')`, signed-in path). Off
   answers `scim_disabled`; on with no stored secret answers `secret_missing` (unreachable
   through the API: `ext_setting_save` refuses to enable without a secret; kept as a guard
   for a directly edited row).
2. **Token** — the stored secret must pass the exact bearer check the public endpoint
   enforces: SCIM on, a stored secret, and a timing-safe match. The comparison is factored
   into `scimTokenMatches()`, shared by `requireScim()` and the test, so the two can never
   drift apart. The test feeds the stored secret itself as the presented token, which proves
   it decrypts correctly and satisfies the endpoint's predicate. The test never consumes the
   public SCIM rate limit (it does not call `requireScim()`).
3. **Endpoint** — the probe runs the real SCIM List door (`SELECT scim_list(NULL::text)`) in
   its own transaction with the signed `scim_inbound` job context — the same context the
   public endpoint runs in — because a public door cannot run inside a request transaction
   (the `doorJob` guard refuses it). It reads the provisioned-user count only and writes
   nothing. A database error from the probe is mapped the same way `doorJob` maps one.

## Links and relations

- `ext_integration_settings` (kind `scim`, migration 4296): `enabled`, `config`, `secret_enc`.
  The test reads only; it never writes the setting.
- `scim_identities` (migration 4296): read by the probe through `scim_list` for the user
  count; no row is created, changed or deleted.
- The public SCIM doors (`POST/GET/PUT/PATCH/DELETE /scim/v2/Users`, `GET /scim/v2/Groups`,
  migration 8109) are unchanged; `requireScim()` behaviour is unchanged (only the
  comparison moved into the shared helper).
- No new table, function, grant, permission key, role, RLS change, job or data-reset entry.

## Triggers

- Only the admin endpoint above. Nothing is wired into task, record or user flows; no
  background job; no silent auto-test. The admin presses the button (below) and reads the
  result.

## Input

- The stored `scim` setting (enabled flag, config, encrypted secret) — admin-entered in
  Settings; nothing else. The endpoint takes no body and no token input: the token under
  test is always the stored one.

## Output

- The 200 result above. On failure the message says what to do (enable SCIM first, save the
  token first, save the token again). The response never contains the token
  (`JSON.stringify(result)` is asserted token-free in the test).

## UI door

The web door is `useTestScim()` (`apps/web/src/api/settings.ts`, type `ScimTestResult`) plus
the `extint.test` label (EN "Test connection", AR "اختبار الاتصال"). The button itself lives
in the SCIM card of `ExternalIntegrations.tsx`, which is owned by the open page PRs
(#3882–#3886) and does not exist on main, so it is wired there — not rebuilt here. Exact
snippet, inside `IntegrationCard` next to the save button, shown only for the SCIM card:

```tsx
{item.kind === 'scim' && <ScimTestButton />}
```

```tsx
function ScimTestButton() {
  const { t } = useTranslation();
  const test = useTestScim();
  const [result, setResult] = useState<ScimTestResult | null>(null);
  return (
    <div className="mt-3">
      <button
        className="btn btn-secondary"
        disabled={test.isPending}
        onClick={async () => setResult(await test.mutateAsync({}))}
      >
        {t('extint.test')}
      </button>
      {test.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(test.error)}</p>}
      {result && (
        <p className="mt-2 text-sm" role="status">
          {result.message}
        </p>
      )}
    </div>
  );
}
```

(`useTestScim`, `ScimTestResult` and `errText` are already imported/available on the page;
`useState` is already imported.)

## Tests

`apps/api/test/external-integrations-scim-test.test.ts`: a viewer gets 403; off reports
`scim_disabled` with the secret nowhere in the body; on with a saved token the test passes
with all four checks true and counts the one user provisioned through the public SCIM
endpoint; the public endpoint still refuses a wrong token; off again reports
`scim_disabled`.
