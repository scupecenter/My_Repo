import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { useDesignerSettings, useReportDesigns, useSaveReportDesign, type DesignElement, type DesignElementKind, type PrintLayout } from '@/api/reportDesigner';
import { errText } from '@/components/FormDialog';
import { PageHeader } from '@/components/PageHeader';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

const KINDS: DesignElementKind[] = ['header', 'logo', 'text', 'image', 'table', 'chart', 'footer'];
const EMPTY: DesignElement = { kind: 'text', grid_row: 1, grid_col: 1, col_span: 12, row_span: 1, z_index: 0, text: '' };
const DEFAULT_LAYOUT: PrintLayout = { page: 'A4', orientation: 'portrait', margins_mm: 15 };

/**
 * Report layout designer as a settings panel (C1-5, migration 10280). ADR 0016 section 7 rejects a drag-and-drop
 * designer, so this panel places every element by numbered grid rows and columns: the list is edited like settings,
 * moved with up/down buttons, and every arrangement has a keyboard alternative. On a small screen the layout is
 * shown read-only (no free editing on small screens). The shared A4 print layout is derived from the elements.
 */
export function ReportDesignerPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const { reportKey = '' } = useParams();
  const designs = useReportDesigns(reportKey);
  const settings = useDesignerSettings();
  const save = useSaveReportDesign(reportKey);
  const [elements, setElements] = useState<DesignElement[]>([]);
  const [layout, setLayout] = useState<PrintLayout>(DEFAULT_LAYOUT);
  const [kind, setKind] = useState<DesignElementKind>('text');
  const [shared, setShared] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const fn = () => setNarrow(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  const loaded = designs.data?.mine ?? designs.data?.shared ?? null;
  const [seeded, setSeeded] = useState('');
  const seedKey = `${reportKey}|${loaded?.version ?? 0}|${loaded?.id ?? ''}`;
  if (seeded !== seedKey && designs.data) {
    setSeeded(seedKey);
    setElements(loaded?.elements ?? []);
    setLayout(loaded?.print_layout ?? DEFAULT_LAYOUT);
    setShared(false);
    setErr(null);
  }
  const templates = settings.data?.templates ?? [];
  const enabled = settings.data?.enabled ?? false;
  const move = (i: number, d: -1 | 1) => setElements((c) => { const n = [...c]; const j = i + d; if (j < 0 || j >= n.length) return c; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  const patch = (i: number, p: Partial<DesignElement>) => setElements((c) => c.map((e, j) => (j === i ? { ...e, ...p } : e)));
  const applyTemplate = (key: string) => {
    const tpl = templates.find((x) => x.key === key);
    if (!tpl) return;
    setElements(tpl.elements.map((e) => ({ ...e })));
    toast(t('reportDesigner.template_applied'));
  };
  const doSave = (asShared: boolean) => {
    setErr(null);
    save.mutate({ elements, print_layout: layout, shared: asShared }, {
      onSuccess: () => toast(t('reportDesigner.saved')),
      onError: (e) => setErr(errText(e, t)),
    });
  };
  const num = (v: string | undefined) => (v === '' || v === undefined ? undefined : Number(v));
  const kindLabel = (k: DesignElementKind) => t(`reportDesigner.kind_${k}`);
  const fieldOf = (e: DesignElement) => (e.kind === 'table' || e.kind === 'chart' ? 'source' : e.kind === 'image' || e.kind === 'logo' ? 'src' : 'text');
  const sorted = useMemo(() => [...elements].sort((a, b) => (a.grid_row ?? 0) - (b.grid_row ?? 0) || (a.z_index ?? 0) - (b.z_index ?? 0)), [elements]);

  if (!designs.data || !settings.data) return <div data-testid="page-report-designer"><PageHeader title={t('reportDesigner.title')} subtitle={t('reportDesigner.subtitle')} /><QueryFallback queries={[designs, settings]} testid="report-designer-loading" /></div>;
  if (!enabled) return <div data-testid="page-report-designer"><PageHeader title={t('reportDesigner.title')} subtitle={t('reportDesigner.subtitle')} /><EmptyState title={t('reportDesigner.disabled')} /></div>;
  return (
    <div data-testid="page-report-designer" className="space-y-4">
      <PageHeader title={t('reportDesigner.title')} subtitle={t('reportDesigner.subtitle')} />
      <p className="text-sm text-mute">{t('reportDesigner.report_key', { key: reportKey })} {loaded ? t('reportDesigner.version', { version: loaded.version }) : t('reportDesigner.no_design')}</p>
      {narrow && <p className="text-sm text-mute" data-testid="report-designer-readonly">{t('reportDesigner.readonly_mobile')}</p>}
      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <section className="card space-y-3 p-4" aria-label={t('reportDesigner.elements')}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold">{t('reportDesigner.elements')}</h2>
            {!narrow && <>
              <Select className="input" value={kind} onChange={(e) => setKind(e.target.value as DesignElementKind)} aria-label={t('reportDesigner.kind')} data-testid="report-designer-kind">
                {KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
              </Select>
              <button type="button" className="btn" onClick={() => setElements((c) => [...c, { ...EMPTY, kind, grid_row: c.length + 1 }])} data-testid="report-designer-add"><Plus size={14} aria-hidden /> {t('reportDesigner.add')}</button>
            </>}
            {templates.length > 0 && <Select className="input ms-auto" value="" onChange={(e) => e.target.value && applyTemplate(e.target.value)} aria-label={t('reportDesigner.template')} data-testid="report-designer-template">
              <option value="">{t('reportDesigner.template_pick')}</option>
              {templates.map((x) => <option key={x.key} value={x.key}>{ar && x.name_ar ? x.name_ar : x.name_en}</option>)}
            </Select>}
          </div>
          {elements.length === 0 ? <p className="text-sm text-mute" data-testid="report-designer-empty">{t('reportDesigner.empty')}</p> : (
            <ol className="space-y-2" data-testid="report-designer-list">
              {sorted.map((e) => {
                const i = elements.indexOf(e);
                const field = fieldOf(e);
                return (
                  <li key={`${i}-${e.kind}`} className="space-y-2 rounded border border-line p-3">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">{kindLabel(e.kind)}</span>
                      <span className="text-xs text-mute" data-testid={`report-designer-pos-${i}`}>{t('reportDesigner.position', { row: e.grid_row ?? 1, col: e.grid_col ?? 1 })}</span>
                      {!narrow && <span className="ms-auto flex gap-1">
                        <button type="button" className="btn px-1" aria-label={t('reportDesigner.up')} disabled={i === 0} onClick={() => move(i, -1)} data-testid={`report-designer-up-${i}`}><ArrowUp size={12} aria-hidden /></button>
                        <button type="button" className="btn px-1" aria-label={t('reportDesigner.down')} disabled={i === elements.length - 1} onClick={() => move(i, 1)} data-testid={`report-designer-down-${i}`}><ArrowDown size={12} aria-hidden /></button>
                        <button type="button" className="btn px-1" aria-label={t('reportDesigner.remove')} onClick={() => setElements((c) => c.filter((_, j) => j !== i))} data-testid={`report-designer-remove-${i}`}><Trash2 size={12} aria-hidden /></button>
                      </span>}
                    </div>
                    <label className="block text-sm">{t(`reportDesigner.field_${field}`)}
                      <input className="input mt-1 w-full" value={(e as unknown as Record<string, string | undefined>)[field] ?? ''} disabled={narrow} onChange={(ev) => patch(i, { [field]: ev.target.value } as Partial<DesignElement>)} data-testid={`report-designer-${field}-${i}`} />
                    </label>
                    <div className="grid grid-cols-5 gap-2 text-sm">
                      {(['grid_row', 'grid_col', 'col_span', 'row_span', 'z_index'] as const).map((f) => (
                        <label key={f} className="block">{t(`reportDesigner.${f}`)}
                          <input type="number" className="input mt-1 w-full" value={e[f] ?? ''} disabled={narrow} min={f === 'z_index' ? 0 : 1} max={f === 'grid_col' || f === 'col_span' ? 12 : 100} onChange={(ev) => patch(i, { [f]: num(ev.target.value) } as Partial<DesignElement>)} data-testid={`report-designer-${f}-${i}`} />
                        </label>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {err && <p className="text-sm text-bad" role="alert" data-testid="report-designer-error">{err}</p>}
          {!narrow && <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <button type="button" className="btn" disabled={save.isPending} onClick={() => doSave(false)} data-testid="report-designer-save"><Save size={16} aria-hidden /> {t('reportDesigner.save')}</button>
            <button type="button" className="btn" disabled={save.isPending} onClick={() => doSave(true)} data-testid="report-designer-save-shared">{t('reportDesigner.save_shared')}</button>
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} data-testid="report-designer-shared-flag" />{t('reportDesigner.shared_note')}</label>
          </div>}
        </section>
        <aside className="card space-y-3 p-4" aria-label={t('reportDesigner.print')}>
          <h2 className="text-sm font-bold">{t('reportDesigner.print')}</h2>
          <label className="block text-sm">{t('reportDesigner.page')}
            <Select className="input mt-1 w-full" value={layout.page ?? 'A4'} disabled={narrow} onChange={(e) => setLayout((l) => ({ ...l, page: e.target.value as PrintLayout['page'] }))} data-testid="report-designer-page">
              <option value="A4">A4</option><option value="A3">A3</option><option value="Letter">Letter</option>
            </Select>
          </label>
          <label className="block text-sm">{t('reportDesigner.orientation')}
            <Select className="input mt-1 w-full" value={layout.orientation ?? 'portrait'} disabled={narrow} onChange={(e) => setLayout((l) => ({ ...l, orientation: e.target.value as PrintLayout['orientation'] }))} data-testid="report-designer-orientation">
              <option value="portrait">{t('reportDesigner.portrait')}</option><option value="landscape">{t('reportDesigner.landscape')}</option>
            </Select>
          </label>
          <label className="block text-sm">{t('reportDesigner.margins')}
            <input type="number" className="input mt-1 w-full" value={layout.margins_mm ?? 15} disabled={narrow} min={0} max={50} onChange={(e) => setLayout((l) => ({ ...l, margins_mm: num(e.target.value) }))} data-testid="report-designer-margins" />
          </label>
          <p className="text-xs text-mute">{t('reportDesigner.print_note')}</p>
        </aside>
      </div>
    </div>
  );
}
