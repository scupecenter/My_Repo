import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useListCatalogues } from '@/api/lists';
import { useColumnAdmin, useColumnDetails, useColumnSections, useDeactivateColumn, useDeleteColumn, useReactivateColumn, useUpdateColumn } from '@/api/siteMasterColumns';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import type { ColCtx } from './studio/studioCtx';
import { useAsk } from './studio/studioCtx';
import { colName, Dialogs, RowActions, type Dlg } from './studio/StudioColumns';
import { LoadingSkeleton } from '@/components/States';

/** The six Site Master streams the Columns page lists (the Dismantle menu is a register of its own and is listed with the registers). */
export const STREAM_MENUS = ['design_acq', 'sow', 'cw', 'te', 'hoto', 'om'] as const;
export type StreamMenu = (typeof STREAM_MENUS)[number];
export const STREAM_PREFIX = 'stream:';
export const isStreamKey = (k: string) => k.startsWith(STREAM_PREFIX) && (STREAM_MENUS as readonly string[]).includes(k.slice(STREAM_PREFIX.length));

/**
 * Settings > Registers > Columns for a Site Master stream: the columns of the stream in Master order, with the same row actions and rules as the Workflow
 * Studio (rename, type, dropdown list, menus, hide, delete). Writes go through the same /site-master/columns endpoints: reason, step-up, version and audit unchanged.
 */
export function StreamColumns({ menu }: { menu: StreamMenu }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const q = useColumnAdmin();
  const lists = useListCatalogues().data ?? [];
  const { askReason, node } = useAsk();
  const W = { colCreate: undefined as never, colUpdate: useUpdateColumn(), colDeactivate: useDeactivateColumn(), colReactivate: useReactivateColumn(), colDelete: useDeleteColumn(), colSections: useColumnSections() };
  const forbidden = q.error instanceof ApiError && q.error.status === 403;
  const c: ColCtx = { W, askReason, canCols: !forbidden };
  const cols = (q.data?.items ?? []).filter((x) => x.sections.includes(menu)).sort((a, b) => a.display_order - b.display_order);
  const details = useColumnDetails(cols.filter((x) => x.is_added && !x.is_protected).map((x) => x.ord)).data;
  const [dlg, setDlg] = useState<Dlg>(null);
  const listName = (code: string | null) => { const l = lists.find((x) => x.code === code); return l ? (ar && l.name_ar ? l.name_ar : l.name_en) : code; };
  const scols: StdCol<(typeof cols)[number]>[] = [
    { id: 'col', label: t('studio.columns.col'), w: 80, pinned: true, card: 'title', text: (x) => x.letter, cell: (x) => <span className="mono" dir="ltr">{x.letter}</span> },
    { id: 'name', label: t('studio.columns.name'), w: 240, card: 'line', text: (x) => colName(x, ar), cell: (x) => <>{colName(x, ar)}{x.is_protected && <span className="chip ms-2" title={x.protected_reason ?? undefined}>{t('studio.columns.protected')}</span>}</> },
    { id: 'type', label: t('studio.columns.type'), w: 140, card: 'line', text: (x) => t(`studio.columns.type_${x.value_type}`), cell: (x) => <>{t(`studio.columns.type_${x.value_type}`)}</> },
    { id: 'list', label: t('studio.columns.list'), w: 180, card: 'line', text: (x) => (x.value_type === 'list' ? (listName(x.list_catalogue) ?? '') : ''), cell: (x) => <>{x.value_type === 'list' ? listName(x.list_catalogue) : ''}</> },
    { id: 'state', label: t('studio.columns.state'), w: 110, card: 'status', text: (x) => t(x.is_active ? 'regcols.active' : 'regcols.inactive'), cell: (x) => <>{t(x.is_active ? 'regcols.active' : 'regcols.inactive')}</> },
    { id: 'actions', label: '', w: 200, action: true, card: 'line', text: () => '', cell: (x) => <RowActions c={c} col={x} del={details?.[x.ord]?.delete_mode === 'hard'} onDialog={(kind) => setDlg({ kind, col: x })} /> },
  ];
  return (
    <div className="space-y-2" data-testid={`stream-columns-${menu}`}>
      <p className="text-sm text-mute">{t('regcols.stream_note', { stream: t(`studio.columns.menu_${menu}`) })}{' '}
        <Link to="/admin/settings/workflow/editor" className="text-accentText underline" data-testid="stream-columns-add">{t('regcols.stream_add')}</Link></p>
      {q.isLoading && <LoadingSkeleton rows={3} />}
      {q.isError && <p role="alert" className="text-lateInk">{forbidden ? t('studio.columns.no_access') : t('errors.generic')}</p>}
      {q.data && (
        <StandardTable<(typeof cols)[number]> screen="stream-columns" testid="stream-columns-table" cols={scols} rows={cols} rowId={(x) => String(x.ord)} rowTestId={(x) => `stream-col-row-${x.letter}`} rowAttrs={(x) => ({ 'data-active': String(x.is_active) })} noun="items" exportName="stream-columns" />
      )}
      <Dialogs c={c} dlg={dlg} onClose={() => setDlg(null)} />
      {node}
    </div>
  );
}
