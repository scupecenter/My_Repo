import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLibrary } from '@/api/documents';
import { useLibraryRetention, useSaveLibraryRetention } from '@/api/library';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Documents > Retention (WH-18, contract 0.15.1515): the retention years per document type. An approved
 * document older than its type's retention is hidden from the Archive and listed on Library > Disposal; nothing is
 * deleted. System Admin or an all-regions delegate of admin.settings, a reason, If-Match; audited by the server.
 */
export function LibraryRetention() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const s = useLibraryRetention();
  const types = useLibrary({ include_inactive: true });
  const save = useSaveLibraryRetention();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [saving, setSaving] = useState(false);
  if (!s.data || !types.data) return <QueryFallback queries={[s, types]} testid="lret-loading" />;
  const base: Record<string, string> = Object.fromEntries(s.data.rows.map((r) => [r.doc_type_id, String(r.years)]));
  const d = draft ?? base;
  const setYears = (id: string, v: string) => { const n = { ...d }; if (v.trim() === '') delete n[id]; else n[id] = v; setDraft(n); };
  const bad = (v: string | undefined) => v !== undefined && v.trim() !== '' && (!/^[0-9]{1,3}$/.test(v.trim()) || Number(v) < 1 || Number(v) > 100);
  const valid = !Object.values(d).some(bad);
  const rows = Object.entries(d).filter(([, v]) => !bad(v)).map(([doc_type_id, v]) => ({ doc_type_id, years: Number(v) }));
  const dirty = draft !== null && JSON.stringify(Object.fromEntries(Object.entries(d).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, String(Number(v))]))) !== JSON.stringify(base);
  const nameOf = (code: string, en: string, ar: string | null | undefined) => (i18n.language === 'ar' && ar) || en || code;
  const submit = (reason: string) => save.mutate({ rows, reason, version: s.data!.version }, { onSuccess: () => { setSaving(false); setDraft(null); toast(t('lret.saved')); } });
  return (
    <div className="space-y-4" data-testid="settings-library-retention">
      <div><h2 className="font-bold">{t('lret.title')}</h2><p className="text-sm text-mute">{t('lret.note')}</p></div>
      <div className="card overflow-auto p-2">
        <table className="w-full text-sm" data-testid="lret-table">
          <thead><tr className="text-mute"><th className="p-1 text-start">{t('lret.col_type')}</th><th className="p-1 text-start">{t('lret.col_years')}</th></tr></thead>
          <tbody>
            {[...types.data].sort((a, b) => a.code.localeCompare(b.code)).map((dt) => (
              <tr key={dt.id} className="border-t border-line" data-testid={`lret-row-${dt.code}`}>
                <td className="p-1"><span className="mono">{dt.code}</span> {nameOf(dt.code, dt.name_en ?? '', dt.name_ar)}</td>
                <td className="p-1">
                  <input type="number" min={1} max={100} className={`input w-28 ${bad(d[dt.id]) ? 'border-lateInk' : ''}`} data-testid={`lret-years-${dt.code}`}
                    value={d[dt.id] ?? ''} placeholder={t('lret.keep_forever')} aria-label={`${t('lret.col_years')}: ${dt.code}`}
                    onChange={(e) => setYears(dt.id, e.target.value)} />
                  {bad(d[dt.id]) && <span className="ms-2 text-xs text-lateInk" data-testid={`lret-bad-${dt.code}`}>{t('lret.range')}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <UnsavedGuard scope="settings" dirty={dirty && valid} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ rows, reason, version: s.data!.version }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <button type="button" className="btn btn-primary" data-testid="lret-save" disabled={!valid || !dirty} onClick={() => setSaving(true)}>{t('common.save')}</button>
      <FormDialog open={saving} onClose={() => setSaving(false)} title={t('lret.title')} testid="lret-save-dialog" busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
        onSubmit={submit} />
    </div>
  );
}
