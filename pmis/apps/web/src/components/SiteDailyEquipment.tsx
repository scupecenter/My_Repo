import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useListCatalogue } from '@/api/lists';
import { useRegisterRecords } from '@/api/registers';
import { useDailyEquipment, useSaveDailyEquipment, type EquipmentInput, type EquipmentLine } from '@/api/siteDailyEquipment';
import type { RegisterRecord } from '@/api/types';
import { errText, FormDialog } from './FormDialog';

type Row = { key: number; link: string; label: string; name: string; qty: string; hours: string; status: string; note: string };
const blank = (key: number): Row => ({ key, link: '', label: '', name: '', qty: '1', hours: '', status: '', note: '' });
const rowFrom = (line: EquipmentLine, key: number): Row => ({
  key, link: line.equipment_record_id ?? '', label: line.equipment_label ?? '', name: line.equipment_name ?? '',
  qty: String(line.qty), hours: line.hours_used == null ? '' : String(line.hours_used), status: line.status, note: line.note ?? '',
});
const toLine = (row: Row): EquipmentInput => ({ equipment_record_id: row.link || null, equipment_name: row.name.trim() || null,
  qty: Number(row.qty), hours_used: row.hours === '' ? null : Number(row.hours), status: row.status, note: row.note || null });

export function SiteDailyEquipment({ record, busy }: { record: RegisterRecord; busy: boolean }) {
  const { t, i18n } = useTranslation();
  const q = useDailyEquipment(record.id, record.version);
  const statuses = useListCatalogue('DailyEquipmentStatus');
  const save = useSaveDailyEquipment(record.id);
  const [draft, setDraft] = useState<{ version: number; next: number; rows: Row[] } | null>(null);
  const [search, setSearch] = useState('');
  const equipment = useRegisterRecords('tools_equipment', { q: search, region_id: '', state: 'approved', record_type: '' }, draft !== null);
  const [error, setError] = useState<string | null>(null);
  const allStatuses = statuses.data?.values ?? [];
  const active = allStatuses.filter((v) => statuses.data?.is_active && v.is_active);
  const statusName = (code: string) => {
    const v = allStatuses.find((x) => x.code === code);
    return v ? (i18n.language.startsWith('ar') && v.label_ar) || v.label_en : code;
  };
  const options = new Map<string, string>();
  for (const item of equipment.data?.pages.flatMap((p) => p.items) ?? []) {
    if (!item.entity_id) continue;
    options.set(item.entity_id, [item.data.equipment_no, item.data.name].filter((v) => typeof v === 'string').join(' ').trim());
  }
  const editable = !busy && q.data?.version === record.version && record.state === 'entry' && record.allowed_actions?.includes('edit');
  const setRows = (fn: (rows: Row[]) => Row[]) => setDraft((prev) => prev && { ...prev, rows: fn(prev.rows) });
  const patch = (key: number, delta: Partial<Row>) => setRows((rows) => rows.map((row) => row.key === key ? { ...row, ...delta } : row));
  const rows = draft?.rows ?? [];
  const valid = draft !== null && rows.every((r) => (r.link || r.name.trim()) && active.some((s) => s.code === r.status)
    && /^\d{1,3}$/.test(r.qty) && Number(r.qty) >= 1
    && (r.hours === '' || (/^\d{1,2}(\.\d)?$/.test(r.hours) && Number(r.hours) <= 24)));
  const stale = draft !== null && (draft.version !== record.version || record.state !== 'entry');
  return (
    <section aria-label={t('sdrEquipment.title')} className="space-y-2" data-testid="sdr-equipment">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{t('sdrEquipment.title')}</h3>
        {editable && <button type="button" className="btn" onClick={() => {
          if (!q.data) return;
          setError(null); setSearch('');
          setDraft({ version: q.data.version, rows: q.data.items.map(rowFrom), next: q.data.items.length });
        }}>{t('sdrEquipment.edit')}</button>}
      </div>
      {q.isPending && <p className="text-sm text-mute">{t('sdrEquipment.loading')}</p>}
      {q.isError && <p role="alert" className="text-sm text-lateInk">{errText(q.error, t)}</p>}
      {q.data?.items.length === 0 && <p className="text-sm text-mute">{t('sdrEquipment.empty')}</p>}
      <ul className="space-y-1 text-sm">
        {q.data?.items.map((line) => <li key={line.id}>
          <strong>{line.equipment_name || line.equipment_label || t('sdrEquipment.unavailableLink')}</strong>
          {' · '}{t('sdrEquipment.qty')}: {line.qty}{' · '}{statusName(line.status)}
          {line.hours_used != null && ` · ${t('sdrEquipment.hours')}: ${line.hours_used}`}
          {line.note && <p className="whitespace-pre-wrap text-mute">{line.note}</p>}
        </li>)}
      </ul>
      {draft && <FormDialog open onClose={() => { if (!save.isPending) setDraft(null); }} title={t('sdrEquipment.edit')}
        testid={`sdr-equipment-${record.id}`} submitTestid="sdr-equipment-save" wide withReason={false} busy={save.isPending}
        error={stale ? t('sdrEquipment.stale') : error} disabled={!valid || stale || busy} onSubmit={() => {
          save.mutate({ version: draft.version, lines: rows.map(toLine) }, {
            onSuccess: () => setDraft(null), onError: (e) => setError(errText(e, t)),
          });
        }}>
        <p className="text-sm text-mute">{t('sdrEquipment.hint')}</p>
        {!equipment.isError && <label className="block text-sm">{t('sdrEquipment.search')}<input type="search" className="input" value={search} onChange={(e) => setSearch(e.target.value)} /></label>}
        {equipment.hasNextPage && <button type="button" className="btn" disabled={equipment.isFetchingNextPage} onClick={() => { void equipment.fetchNextPage(); }}>{t('sdrEquipment.more')}</button>}
        {statuses.isError && <p role="alert" className="text-sm text-lateInk">{errText(statuses.error, t)}</p>}
        {rows.map((r, index) => <fieldset key={r.key} className="grid grid-cols-1 gap-2 rounded border border-line p-2 sm:grid-cols-2" disabled={save.isPending}>
          <legend className="text-sm text-mute">{index + 1}</legend>
          <label className="text-sm">{t('sdrEquipment.link')}<select className="input" value={r.link} onChange={(e) => patch(r.key, { link: e.target.value, label: options.get(e.target.value) ?? '' })}>
            <option value="">{t('sdrEquipment.noLink')}</option>
            {r.link && !options.has(r.link) && <option value={r.link}>{r.label || t('sdrEquipment.unavailableLink')}</option>}
            {[...options].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select></label>
          <label className="text-sm">{t('sdrEquipment.name')}<input className="input" maxLength={200} value={r.name} onChange={(e) => patch(r.key, { name: e.target.value })} /></label>
          <label className="text-sm">{t('sdrEquipment.qty')}<input className="input" type="number" min={1} max={999} step={1} value={r.qty} onChange={(e) => patch(r.key, { qty: e.target.value })} /></label>
          <label className="text-sm">{t('sdrEquipment.hours')}<input className="input" type="number" min={0} max={24} step={0.1} value={r.hours} onChange={(e) => patch(r.key, { hours: e.target.value })} /></label>
          <label className="text-sm">{t('sdrEquipment.status')}<select className="input" value={r.status} onChange={(e) => patch(r.key, { status: e.target.value })}>
            <option value="">{t('sdrEquipment.chooseStatus')}</option>
            {r.status && !active.some((v) => v.code === r.status) && <option value={r.status} disabled>{statusName(r.status)}</option>}
            {active.map((v) => <option key={v.code} value={v.code}>{statusName(v.code)}</option>)}
          </select></label>
          <label className="text-sm">{t('sdrEquipment.note')}<input className="input" maxLength={500} value={r.note} onChange={(e) => patch(r.key, { note: e.target.value })} /></label>
          <button type="button" className="btn self-start" onClick={() => setRows((rs) => rs.filter((row) => row.key !== r.key))}>{t('sdrEquipment.remove')}</button>
        </fieldset>)}
        <button type="button" className="btn" disabled={rows.length >= 100 || save.isPending} onClick={() => setDraft((prev) => prev && { ...prev, next: prev.next + 1, rows: [...prev.rows, blank(prev.next)] })}>{t('sdrEquipment.add')}</button>
      </FormDialog>}
    </section>
  );
}
