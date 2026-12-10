import { Download, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api, ApiError } from '@/api/client';
import { useToast } from '@/components/Toast';
import {
  BUNDLE_ENTRIES,
  buildBundle,
  diffValues,
  parseBundle,
  pickValue,
  type BundleEntry,
  type BundleFile,
  type DiffRow,
  SYSTEM_VERSION,
} from '@/lib/settingsBundle';

interface PlanItem {
  entry: BundleEntry;
  value: Record<string, unknown>;
  rows: DiffRow[];
}
interface Plan {
  items: PlanItem[];
  readOnly: string[];
  unknownKeys: string[];
  unchanged: string[];
  /** The system version of the file when it differs from this system's, else null. */
  versionFrom: string | null;
}
interface ApplyResult {
  key: string;
  ok: boolean;
  error?: string;
}

const errText = (e: unknown): string => (e instanceof ApiError ? `${e.message}${e.code ? ` (${e.code})` : ''}` : String(e));
const short = (v: unknown): string => {
  const s = JSON.stringify(v ?? null);
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
};

/**
 * R2-13 / SL-5 (Settings > Data > Settings bundle): download the whole-object settings as one JSON file, and load a
 * file back with a diff before anything is written. Reads and writes go through the existing settings endpoints, so
 * rights, validation, If-Match, step-up and the audit log are exactly the ones of each settings screen. What the
 * bundle covers and what it does not is listed on the page (lib/settingsBundle has the catalogue).
 */
export function SettingsBundle() {
  const { t } = useTranslation();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [exported, setExported] = useState<{ count: number; skipped: string[] } | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [reason, setReason] = useState('');
  const [results, setResults] = useState<ApplyResult[] | null>(null);

  const doExport = async () => {
    setBusy(true);
    setExported(null);
    const values: Record<string, Record<string, unknown>> = {};
    const skipped: string[] = [];
    for (const entry of BUNDLE_ENTRIES) {
      try {
        values[entry.key] = pickValue(entry, await api.get(entry.get));
      } catch {
        skipped.push(entry.key);
      }
    }
    const bundle = buildBundle(values);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `settings-bundle-${bundle.exported_at.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setExported({ count: Object.keys(values).length, skipped });
    setBusy(false);
  };

  const onFile = async (f: File) => {
    setBusy(true);
    setPlan(null);
    setResults(null);
    setReason('');
    const parsed = parseBundle(await f.text());
    if (!parsed.ok) {
      toast(t(`bundle.bad_${parsed.error}`));
      setBusy(false);
      return;
    }
    const file: BundleFile = parsed.file;
    const plan: Plan = { items: [], readOnly: [], unknownKeys: parsed.unknownKeys, unchanged: [], versionFrom: parsed.file.system_version !== SYSTEM_VERSION ? (parsed.file.system_version || '?') : null };
    for (const entry of BUNDLE_ENTRIES) {
      const value = file.settings[entry.key];
      if (!value) continue;
      let doc: Record<string, unknown>;
      try {
        doc = (await api.get(entry.get)) as Record<string, unknown>;
      } catch {
        plan.readOnly.push(entry.key);
        continue;
      }
      if (doc.can_edit === false) {
        plan.readOnly.push(entry.key);
        continue;
      }
      const rows = diffValues(entry.key, pickValue(entry, doc), value);
      if (rows.length > 0) plan.items.push({ entry, value, rows });
      else plan.unchanged.push(entry.key);
    }
    setPlan(plan);
    setBusy(false);
  };

  const doApply = async () => {
    if (!plan || !reason.trim()) return;
    setBusy(true);
    const out: ApplyResult[] = [];
    for (const item of plan.items) {
      try {
        // A fresh read right before the write, so the If-Match version is current and a change in between is not overwritten blindly.
        const fresh = (await api.get(item.entry.get)) as Record<string, unknown>;
        await api.put(item.entry.put, { version: fresh.version as number, body: { ...item.value, reason: reason.trim() } });
        out.push({ key: item.entry.key, ok: true });
      } catch (e) {
        out.push({ key: item.entry.key, ok: false, error: errText(e) });
      }
    }
    setResults(out);
    setBusy(false);
  };

  const changedCount = plan?.items.reduce((n, i) => n + i.rows.length, 0) ?? 0;
  return (
    <section className="card space-y-4 p-4" data-testid="page-settings-bundle">
      <div>
        <h2 className="font-bold">{t('bundle.title')}</h2>
        <p className="text-sm text-mute">{t('bundle.note')}</p>
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('bundle.export_title')}</h3>
        <button type="button" className="btn" data-testid="bundle-export" disabled={busy} onClick={() => void doExport()}>
          <Download size={14} aria-hidden /> {busy ? t('bundle.working') : t('bundle.export')}
        </button>
        {exported && (
          <p className="text-sm text-mute" data-testid="bundle-export-done">
            {t('bundle.export_done', { count: exported.count })}
            {exported.skipped.length > 0 && <> {t('bundle.export_skipped', { list: exported.skipped.join(', ') })}</>}
          </p>
        )}
      </div>

      <div className="space-y-2 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">{t('bundle.import_title')}</h3>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          data-testid="bundle-file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onFile(f);
            e.target.value = '';
          }}
        />
        <button type="button" className="btn" data-testid="bundle-choose" disabled={busy} onClick={() => fileRef.current?.click()}>
          <Upload size={14} aria-hidden /> {t('bundle.choose')}
        </button>
        {plan && (
          <div className="space-y-3" data-testid="bundle-plan">
            {plan.versionFrom !== null && <p className="text-sm text-mute" data-testid="bundle-version">{t('bundle.version_differs', { from: plan.versionFrom, to: SYSTEM_VERSION })}</p>}
            {plan.unknownKeys.length > 0 && <p className="text-sm text-mute" data-testid="bundle-unknown">{t('bundle.unknown', { list: plan.unknownKeys.join(', ') })}</p>}
            {plan.readOnly.length > 0 && <p className="text-sm text-mute" data-testid="bundle-readonly">{t('bundle.readonly', { list: plan.readOnly.join(', ') })}</p>}
            {plan.items.length === 0 ? (
              <p className="text-sm" data-testid="bundle-no-changes">{t('bundle.no_changes')}</p>
            ) : (
              <>
                <h4 className="text-sm font-semibold">{t('bundle.diff_title', { count: changedCount })}</h4>
                <ul className="space-y-1 text-sm">
                  {plan.items.flatMap((item) =>
                    item.rows.map((r) => (
                      <li key={r.path} className="rounded-md border border-line p-2" data-testid={`bundle-diff-${r.path}`}>
                        <span className="mono text-xs">{r.path}</span>
                        <span className="mt-1 block"><span className="text-mute">{t('bundle.before')}</span> <code className="text-xs">{short(r.before)}</code></span>
                        <span className="block"><span className="text-mute">{t('bundle.after')}</span> <code className="text-xs">{short(r.after)}</code></span>
                      </li>
                    )),
                  )}
                </ul>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="input w-72"
                    data-testid="bundle-reason"
                    placeholder={t('bundle.reason_ph')}
                    aria-label={t('bundle.reason_ph')}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <button type="button" className="btn btn-accent" data-testid="bundle-apply" disabled={busy || !reason.trim()} onClick={() => void doApply()}>
                    {busy ? t('bundle.working') : t('bundle.apply', { count: plan.items.length })}
                  </button>
                </div>
                <p className="text-xs text-mute">{t('bundle.apply_note')}</p>
              </>
            )}
          </div>
        )}
        {results && (
          <ul className="space-y-1 text-sm" data-testid="bundle-results">
            {results.map((r) => (
              <li key={r.key} data-testid={`bundle-result-${r.key}`} className={r.ok ? '' : 'text-danger'}>
                {r.ok ? t('bundle.result_ok', { key: r.key }) : t('bundle.result_fail', { key: r.key, error: r.error })}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-1 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">{t('bundle.coverage_title')}</h3>
        <ul className="flex flex-wrap gap-1" data-testid="bundle-coverage">
          {BUNDLE_ENTRIES.map((e) => (
            <li key={e.key}>
              <Link to={e.route} className="btn px-2 py-1 text-xs" data-testid={`bundle-link-${e.key}`}>{t(`bundle.label_${e.key.replace(/-/g, '_')}`)}</Link>
            </li>
          ))}
        </ul>
        <p className="text-xs text-mute" data-testid="bundle-excluded">{t('bundle.excluded')}</p>
      </div>
    </section>
  );
}
