import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { downloadSettingsTransfer, useApplyTransfer, useTransferLog, useValidateTransfer, type TransferFile } from '@/api/settingsTransfer';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { QueryFallback } from '@/components/States';
import { transferCountdownRemaining } from './transferCountdown';

/**
 * C1-11 (migration 10302): the full settings export/import (E3). The export downloads every settings row
 * as one versioned JSON file with secrets redacted. The import validates the file first and shows the
 * dry-run (what would change, what is refused and why) before anything is written; applying needs the
 * 10-second countdown and a reason, and reports every key. Secrets redacted on export are never applied:
 * re-enter them by hand or leave the key out. The Settings bundle page covers a fixed catalogue with the
 * same dry-run; this screen covers the whole store.
 */
export function SettingsTransferPage() {
  const { t } = useTranslation();
  const [file, setFile] = useState<TransferFile | null>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const log = useTransferLog();
  const validate = useValidateTransfer();
  const apply = useApplyTransfer();

  const preview = validate.data ?? null;
  const remaining = preview ? transferCountdownRemaining(preview.validated_at, now) : 0;
  useEffect(() => {
    if (!preview || remaining <= 0) return;
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, [preview, remaining]);

  const pickFile = async (f: File | undefined) => {
    setErr(null);
    setFile(null);
    validate.reset();
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text()) as TransferFile;
      if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as TransferFile).settings)) {
        setErr(t('transfer.bad_not_file'));
        return;
      }
      setFile(parsed);
    } catch {
      setErr(t('transfer.bad_not_json'));
    }
  };

  const runValidate = () => {
    if (!file) return;
    setErr(null);
    validate.mutate(file, { onError: (e) => setErr(errText(e, t)) });
  };

  const runApply = () => {
    if (!preview) return;
    if (reason.trim().length < 3) { setErr(t('transfer.reason_needed')); return; }
    setErr(null);
    apply.mutate({ preview_id: preview.preview_id, reason: reason.trim(), confirmed: true }, { onError: (e) => setErr(errText(e, t)) });
  };

  return (
    <div data-testid="page-settings-transfer">
      <PageHeader title={t('transfer.title')} subtitle={t('transfer.note')} />
      <section aria-label={t('transfer.export_title')}>
        <h2>{t('transfer.export_title')}</h2>
        <p>{t('transfer.export_note')}</p>
        <button data-testid="transfer-export" onClick={() => void downloadSettingsTransfer().catch((e: unknown) => setErr(e instanceof Error ? e.message : t('transfer.export_failed')))}>{t('transfer.export')}</button>
      </section>
      <section aria-label={t('transfer.import_title')}>
        <h2>{t('transfer.import_title')}</h2>
        <label>{t('transfer.choose')}
          <input data-testid="transfer-file" type="file" accept="application/json,.json" onChange={(e) => void pickFile(e.target.files?.[0])} />
        </label>
        {file && <p data-testid="transfer-file-summary">{t('transfer.file_summary', { count: file.settings.length, version: file.schema_version })}</p>}
        <button data-testid="transfer-validate" onClick={runValidate} disabled={!file || validate.isPending}>{t('transfer.validate')}</button>
        {preview && (
          <div>
            <p data-testid="transfer-preview-summary">{t('transfer.preview_summary', { apply: preview.to_apply.length, rejected: preview.rejected.length })}</p>
            {preview.to_apply.length > 0 && (
              <table>
                <thead><tr><th>{t('transfer.key')}</th><th>{t('transfer.before')}</th><th>{t('transfer.after')}</th></tr></thead>
                <tbody>
                  {preview.to_apply.map((c) => (
                    <tr key={`${c.scope}-${c.key}`}><td>{c.key}</td><td>{JSON.stringify(c.before)}</td><td>{JSON.stringify(c.after)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {preview.rejected.length > 0 && (
              <ul>
                {preview.rejected.map((r, i) => <li key={`${r.key}-${i}`} data-testid={`transfer-rejected-${i}`}>{r.key}: {r.reason}</li>)}
              </ul>
            )}
            <label>{t('transfer.reason')}
              <input data-testid="transfer-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('transfer.reason_hint')} />
            </label>
            <button data-testid="transfer-apply" onClick={runApply} disabled={remaining > 0 || apply.isPending}>
              {remaining > 0 ? t('transfer.apply_countdown', { seconds: remaining }) : t('transfer.apply')}
            </button>
          </div>
        )}
        {apply.data && (
          <div>
            <p data-testid="transfer-applied-summary">{t('transfer.applied_summary', { count: apply.data.applied.length, rejected: apply.data.rejected.length })}</p>
            <ul>
              {apply.data.applied.map((a) => <li key={`${a.scope}-${a.key}`}>{a.key}: {t('transfer.applied')}</li>)}
              {apply.data.rejected.map((r, i) => <li key={`rej-${i}`}>{r.key}: {r.reason}</li>)}
            </ul>
          </div>
        )}
      </section>
      <section aria-label={t('transfer.log_title')}>
        <h2>{t('transfer.log_title')}</h2>
        {!log.data ? <QueryFallback queries={[log]} testid="transfer-log-loading" /> : (
          <ul>
            {log.data.items.map((item) => (
              <li key={item.id}>{item.direction} — {item.keys_count} keys, {item.applied_count} applied, {item.rejected_count} rejected — {item.created_at}</li>
            ))}
          </ul>
        )}
      </section>
      {err && <p role="alert">{err}</p>}
    </div>
  );
}
