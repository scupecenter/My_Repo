import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { saveSiteMasterCell, type SiteMasterMenuItem } from '@/api/siteMaster';
import { BulkEditFlow, type BulkFlowField } from '@/components/BulkEditFlow';
import { errText } from '@/components/FormDialog';
import { anyMissingParent, columnKind, columnOptions, editableOrds, planBulk, runBulk, SKIP_REASONS, type BulkRow, type BulkValue } from '@/lib/siteBulkEdit';

/**
 * Bulk edit of one column for the selected sites (owner request 2026-11-22), on the shared bulk-edit flow. Each eligible cell is saved by the same call as a single
 * inline edit (PATCH /tasks/{id} with If-Match), a few at a time. No new right: the server decides every cell.
 */
export function SitesBulkEdit({ menu, rows, onClose, onRefresh }: { menu: SiteMasterMenuItem; rows: BulkRow[]; onClose: (failed?: string[]) => void; onRefresh: () => Promise<unknown> }) {
  const { t, i18n } = useTranslation();
  const cols = useMemo(() => menu.columns.filter((c) => c.ord !== 1 && c.ord !== 2).sort((a, b) => a.ord - b.ord), [menu]);
  const fields: BulkFlowField[] = useMemo(() => {
    const ok = new Set(editableOrds(rows, cols.map((c) => c.ord)));
    return cols.filter((c) => ok.has(c.ord)).map((c) => ({
      id: String(c.ord), label: c.header, kind: columnKind(rows, c.ord) ?? 'text',
      options: columnOptions(rows, c.ord).map((o) => ({ value: o.value, label: (i18n.language === 'ar' && o.label_ar) || o.label_en })),
      note: columnKind(rows, c.ord) === 'list' && anyMissingParent(rows, c.ord) ? <p className="mt-1 text-xs text-mute" data-testid="bulk-edit-parent-hint">{t('sites.wide_bulk_pick_parent')}</p> : undefined,
    }));
  }, [cols, rows, i18n.language, t]);
  const planOf = (f: BulkFlowField, v: unknown) => planBulk(rows, Number(f.id), f.kind, v as BulkValue | null);
  return (
    <BulkEditFlow
      title={t('sites.wide_bulk_title', { count: rows.length })} rights={t('sites.wide_bulk_rights')} noFields={t('sites.wide_bulk_no_fields')}
      preview={(change, skipped) => t('sites.wide_bulk_preview', { change, skipped })} clearNote={t('sites.wide_bulk_clear_note')}
      fields={fields}
      plan={(f, v) => { const p = planOf(f, v); return { change: p.change.map((c) => c.row.site_code), skipped: p.skipped.map((s) => ({ id: s.row.site_code, reason: s.reason })) }; }}
      skipReasons={SKIP_REASONS} skipLabel={(r, count) => t(`sites.wide_bulk_skip_${r}`, { count })}
      run={async (f, v, ids, onProgress) => {
        const keep = new Set(ids);
        const res = await runBulk(planOf(f, v).change.filter((c) => keep.has(c.row.site_code)), v as BulkValue | null, saveSiteMasterCell, { onProgress });
        return res.map((o) => (o.status === 'saved' ? { id: o.code } : { id: o.code, error: o.http === 403 ? t('sites.wide_bulk_no_right') : errText(o.error, t as (k: string) => string) }));
      }}
      onRefresh={onRefresh} onClose={onClose} />
  );
}
