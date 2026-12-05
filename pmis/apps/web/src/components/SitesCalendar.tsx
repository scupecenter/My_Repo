import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSaveSiteMasterCell, useSiteMasterRows, useSiteMasterSections, type SiteMasterCellSave } from '@/api/siteMaster';
import { taskErrorMessage } from '@/lib/taskErrors';
import { CalendarGrid, CalendarMoveBar, type CalMove } from './CalendarGrid';
import { useTeamCalendar } from '@/api/x';
import { ErrorState, LoadingSkeleton } from './States';
import { useToast } from './Toast';

/**
 * Decision V2: the Site list on a month calendar. One item per site on the chosen Master date column (the same rows, filters and visibility as the
 * grid); the field is chosen in the Layout panel (`calf` in the URL, kept with the saved views); the first date column is the default.
 * N-061: an item can be dragged to another day when the task behind the cell lets the caller edit it (the cell's own `editable` flag). The move asks
 * for confirmation and is then saved through the one cell save path (PATCH /tasks/{task_id}, If-Match the version): its L1 rules, gates and audit apply.
 */
export function SitesCalendar({ query }: { query: Record<string, string | undefined> }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const [sp] = useSearchParams();
  const sections = useSiteMasterSections();
  const master = sections.data?.items.find((m) => m.key === 'master');
  const dateCols = useMemo(() => (master?.columns ?? []).filter((c) => c.value_type === 'date'), [master]);
  const field = useMemo(() => {
    const want = Number(sp.get('calf') ?? '');
    return dateCols.some((c) => c.ord === want) ? want : (dateCols[0]?.ord ?? null);
  }, [sp, dateCols]);
  const rowsQuery = { ...Object.fromEntries(Object.entries(query).filter(([, v]) => v)), limit: 100 };
  const q = useSiteMasterRows(master ? 'master' : undefined, rowsQuery);
  const save = useSaveSiteMasterCell(master ? 'master' : undefined, rowsQuery);
  const [move, setMove] = useState<CalMove | null>(null);
  const [cellSave, setCellSave] = useState<SiteMasterCellSave | null>(null);
  // N-087: optional team overlay, the open planned tasks of the caller's own regions, coloured by the person they are pinned to
  const [team, setTeam] = useState(false);
  const tq = useTeamCalendar(team);
  const items = useMemo(() => (q.data?.rows ?? []).map((r) => {
    const v = field === null ? null : r.values[String(field)];
    return { id: r.site_id, label: r.site_code, date: (v ?? '').slice(0, 10), late: false };
  }), [q.data, field]);
  const byId = useMemo(() => new Map((q.data?.rows ?? []).map((r) => [r.site_id, r])), [q.data]);

  const close = () => { setMove(null); setCellSave(null); };
  const onMove = (id: string, date: string) => {
    const row = byId.get(id);
    const item = items.find((i) => i.id === id);
    const cell = row && field !== null ? row.cells?.[String(field)] : undefined;
    setMove({ label: item?.label ?? id, from: item?.date ?? '', to: date });
    setCellSave(cell?.editable ? { task_id: cell.task_id, version: cell.version, field: cell.field, values: cell.values, value: date } : null);
  };
  const confirmMove = () => cellSave && save.mutate(cellSave, {
    onSuccess: () => { toast(t('calmove.saved')); close(); },
    onError: (e) => { toast(taskErrorMessage(t, e), 'err'); close(); },
  });

  const teamItems = useMemo(() => {
    const people = [...new Set((tq.data ?? []).map((x) => x.holder?.id ?? ''))];
    return (tq.data ?? []).map((x) => ({
      id: x.site_id, date: x.date, late: x.late, tone: people.indexOf(x.holder?.id ?? ''),
      label: `${x.site_code} ${x.name_en} (${x.holder?.display_name ?? t('teamCal.unclaimed')})`,
    }));
  }, [tq.data, t]);

  if (sections.isError || q.isError) return <ErrorState onRetry={() => { void sections.refetch(); void q.refetch(); }} testid="calendar-error" />;
  if (sections.isLoading || q.isLoading) return <LoadingSkeleton testid="calendar-loading" />;
  if (!dateCols.length) return <div className="card p-3 text-sm text-mute" data-testid="sites-calendar-empty">{t('calview.no_columns')}</div>;
  return (
    <div className="card p-3">
      <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="sites-calendar-team" checked={team} onChange={(e) => setTeam(e.target.checked)} />{t('teamCal.toggle')}</label>
      {team && tq.isError && <p role="alert" className="mb-2 text-sm" data-testid="sites-calendar-team-error">{t('errors.generic')}</p>}
      {team && <p className="mb-2 text-xs text-mute">{t('teamCal.hint')}</p>}
      <CalendarGrid testid="sites-calendar" items={team ? teamItems : items} onOpen={(id) => navigate(`/sites/${id}`)} onMove={team ? undefined : onMove} />
      {move && <CalendarMoveBar testid="sites-calendar" move={move} saving={save.isPending} blocked={cellSave ? null : t('calmove.no_edit')} onConfirm={confirmMove} onCancel={close} />}
    </div>
  );
}
