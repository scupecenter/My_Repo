import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApplyPmoRegisterTemplate, usePmoRegisterTemplates, type PmoRegisterTemplate } from '@/api/pmoRegisterTemplates';
import type { RegisterDefinition } from '@/api/types';
import { FormDialog, errText } from '@/components/FormDialog';
import { SitePicker } from '@/components/RegisterFields';
import { useToast } from '@/components/Toast';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/Table';

type SiteSel = { id: string; code: string; region_id?: number } | null;

/**
 * C3-8 (0.15.10423): create starter rows from a PMO register template. The template is picked, its rows are
 * previewed before anything is written, and the apply creates one record per row through the normal create
 * path — a row that fails is reported and the rest still land. A site-scoped register needs a site.
 */
export function PmoTemplateApplyDialog({ def, open, onClose }: { def: RegisterDefinition; open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const key = def.register_key;
  const tpls = usePmoRegisterTemplates(key, open);
  const apply = useApplyPmoRegisterTemplate(key);
  const [picked, setPicked] = useState('');
  const [site, setSite] = useState<SiteSel>(null);
  const [result, setResult] = useState<{ created: number; rejected: number; rejected_rows: { index: number; reason: string }[] } | null>(null);
  const items = tpls.data?.items ?? [];
  const sel: PmoRegisterTemplate | undefined = items.find((x) => x.id === picked) ?? items.find((x) => x.is_default) ?? items[0];
  const cols = useMemo(() => {
    const seen: string[] = [];
    for (const r of sel?.rows ?? []) for (const k of Object.keys(r)) if (!seen.includes(k)) seen.push(k);
    const order = def.fields.map((f) => f.code);
    return seen.sort((a, b) => (order.indexOf(a) < 0 ? 999 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 999 : order.indexOf(b)));
  }, [sel, def.fields]);
  const label = (code: string) => {
    const f = def.fields.find((x) => x.code === code);
    return f ? (i18n.language === 'ar' && f.label_ar ? f.label_ar : f.label_en) : code;
  };
  const val = (v: unknown) => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join(', ') : String(v));
  const siteOk = !def.site_scoped || !!site;
  const enabled = sel?.enabled_for_current_type !== false;
  const doApply = async () => {
    if (!sel) return;
    setResult(null);
    try {
      const r = await apply.mutateAsync({ id: sel.id, body: def.site_scoped ? { site_id: site!.id } : {} });
      if (r.rejected === 0) {
        toast(t('pmoTemplates.applied', { count: r.created }));
        onClose();
      } else {
        setResult({ created: r.created, rejected: r.rejected, rejected_rows: r.rejected_rows });
      }
    } catch (e) {
      toast(errText(e, t), 'err');
    }
  };
  return (
    <FormDialog open={open} onClose={onClose} testid="pmo-template-apply" wide title={t('pmoTemplates.apply_title', { name: def.name_en })}
      onSubmit={() => void doApply()} submitLabel={t('pmoTemplates.apply')} disabled={!sel || !enabled || !siteOk || apply.isPending} busy={apply.isPending} withReason={false}>
      {tpls.isLoading && <p className="text-sm text-mute">{t('common.loading')}</p>}
      {tpls.data && items.length === 0 && <p className="text-sm text-mute">{t('pmoTemplates.none')}</p>}
      {items.length > 0 && (
        <>
          <p className="text-sm text-mute" data-testid="pmo-template-type">{t('pmoTemplates.current_type', { type: tpls.data?.current_pmo_type ?? '' })}</p>
          <label className="text-sm font-semibold">{t('pmoTemplates.pick')}
            <select className="input mt-1 w-full" data-testid="pmo-template-pick" value={sel?.id ?? ''} onChange={(e) => { setPicked(e.target.value); setResult(null); }}>
              {items.map((x) => <option key={x.id} value={x.id}>{x.name_en}{x.is_default ? ` — ${t('pmoTemplates.is_default')}` : ''}</option>)}
            </select>
          </label>
          {sel && !enabled && <p className="text-sm text-lateInk" role="alert" data-testid="pmo-template-wrong-type">{t('pmoTemplates.wrong_type')}</p>}
          {def.site_scoped && (
            <label className="text-sm font-semibold">{t('registers.site')}
              <span className="mt-1 block"><SitePicker value={site} onChange={(s) => setSite(s)} /></span>
            </label>
          )}
          {sel && (
            <div className="overflow-x-auto">
              <Table className="w-full text-sm" data-testid="pmo-template-preview">
                <THead><Tr className="border-b border-line text-start">{cols.map((c) => <Th key={c} className="p-2 text-start font-semibold">{label(c)}</Th>)}</Tr></THead>
                <TBody>
                  {sel.rows.map((r, i) => (
                    <Tr key={i} className="border-t border-line" data-testid={`pmo-template-row-${i}`}>
                      {cols.map((c) => <Td key={c} className="p-2">{val((r as Record<string, unknown>)[c])}</Td>)}
                    </Tr>
                  ))}
                </TBody>
              </Table>
              <p className="mt-1 text-xs text-mute">{t('pmoTemplates.preview_rows', { count: sel.rows.length })}</p>
            </div>
          )}
          {result && (
            <div className="space-y-1 text-sm" data-testid="pmo-template-result">
              <p>{t('pmoTemplates.applied_partial', { created: result.created, rejected: result.rejected })}</p>
              <ul className="space-y-1">
                {result.rejected_rows.map((r) => <li key={r.index} role="alert">{t('pmoTemplates.rejected_row', { row: r.index + 1 })} — {r.reason}</li>)}
              </ul>
            </div>
          )}
        </>
      )}
    </FormDialog>
  );
}
