import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useStaffDirectory } from '@/api/hooks';
import type { StaffCard } from '@/api/types';

const TEAMS = ['cw', 'te', 'both', 'none'] as const;
const REGIONS = ['Tripoli', 'Middle', 'WM', 'Zawia', 'Benghazi', 'GM', 'Sebha', 'All'] as const;

/**
 * REP2-F2 (0.15.9154): the employee directory — find anyone in the staff registry. Every signed-in employee; the
 * database applies the field visibility, so a hidden email or phone shows as hidden and is never leaked. The admin
 * list (full rows) stays in Settings; this page never shows what the card hides.
 */
export function StaffDirectory() {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [team, setTeam] = useState('');
  const [region, setRegion] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [cursor, setCursor] = useState('');
  const [items, setItems] = useState<StaffCard[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const f = useMemo(() => ({ q, team: team || undefined, region: region || undefined, status, limit: 50, cursor: cursor || undefined }), [q, team, region, status, cursor]);
  const page = useStaffDirectory(f);
  const [prevData, setPrevData] = useState(page.data);
  const [prevCursor, setPrevCursor] = useState(cursor);
  // A new page replaces the list; "Load more" appends to it (deduped by employee ID).
  // Adjust during render (not in an effect) when the page or the cursor changes.
  if (page.data !== prevData || cursor !== prevCursor) {
    setPrevData(page.data);
    setPrevCursor(cursor);
    if (page.data) {
      const rows = page.data.items;
      setItems((prev) => (cursor === '' ? rows : [...prev, ...rows.filter((x) => !prev.some((p) => p.employee_id === x.employee_id))]));
      setNext(page.data.page.next_cursor ?? null);
    }
  }
  const reset = () => setCursor('');
  return (
    <section className="space-y-4" data-testid="page-staff-directory">
      <div>
        <h2 className="text-lg font-bold">{t('staff_directory.title')}</h2>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-0 flex-1 py-1 text-sm" value={q} placeholder={t('staff_directory.search')} aria-label={t('staff_directory.search')} data-testid="staff-dir-search"
          onChange={(e) => { setQ(e.target.value); reset(); }} />
        <label className="flex items-center gap-1 text-sm">{t('staff_directory.team')}
          <select className="input w-auto py-1" value={team} data-testid="staff-dir-team" onChange={(e) => { setTeam(e.target.value); reset(); }}>
            <option value="">{t('staff_directory.all')}</option>
            {TEAMS.map((x) => <option key={x} value={x}>{t(`team.${x}`)}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-sm">{t('staff_directory.region')}
          <select className="input w-auto py-1" value={region} data-testid="staff-dir-region" onChange={(e) => { setRegion(e.target.value); reset(); }}>
            <option value="">{t('staff_directory.all')}</option>
            {REGIONS.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-sm">{t('staff_directory.status')}
          <select className="input w-auto py-1" value={status} data-testid="staff-dir-status" onChange={(e) => { setStatus(e.target.value as 'active' | 'inactive' | 'all'); reset(); }}>
            <option value="active">{t('staff_directory.active')}</option>
            <option value="inactive">{t('staff_directory.inactive')}</option>
            <option value="all">{t('staff_directory.all')}</option>
          </select>
        </label>
      </div>
      {page.isSuccess && !items.length && <p className="text-mute" data-testid="staff-dir-empty">{t('staff_directory.empty')}</p>}
      <ul className="space-y-2">
        {items.map((s: StaffCard) => (
          <li key={s.employee_id} className="card flex flex-wrap items-center gap-x-4 gap-y-1 p-3 text-sm" data-testid={`staff-dir-row-${s.employee_id}`}>
            <span className="font-semibold">{s.name_en}</span>
            <span className="text-mute">{s.name_ar}</span>
            <span className="mono text-mute">{s.employee_id}</span>
            <span>{s.position}</span>
            <span className="text-mute">{t(`team.${s.team}`)} · {s.region}</span>
            {s.status === 'inactive' && <span className="chip">{t('staff_directory.inactive_badge')}</span>}
            <span className="text-mute">{s.email ?? t('staff_directory.hidden')}</span>
            <span className="text-mute" dir="ltr">{s.phone ?? t('staff_directory.hidden')}</span>
          </li>
        ))}
      </ul>
      {next && <button type="button" className="btn" data-testid="staff-dir-more" disabled={page.isFetching} onClick={() => setCursor(next)}>{t('staff_directory.more')}</button>}
    </section>
  );
}
