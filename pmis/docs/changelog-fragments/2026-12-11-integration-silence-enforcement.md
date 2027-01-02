## 2026-12-11: Silencing an integration link alerts is honoured in health and radar (PMO-08)

### Added
- The live health read carries `silenced` and `silenced_until` for a silenced link until its time; the signed health-job read keeps the original shape without the two keys (same 9788 limit).
- The credential-expiry radar excludes silenced link identities and the source keys bound to them until the silence ends, so no expiry alert shows for a silenced link; credentials return to the list when the silence ends.
- Test `integration-erp-silence.test.ts`: refusing a past silence, live and job health reads, the radar before and after silencing and link isolation, and the audit line.

### Security
- No change to doors or grants; silencing itself is unchanged (requires an edit and a reason and refuses the past). The change is read-only in the health-read outputs and the radar list.
