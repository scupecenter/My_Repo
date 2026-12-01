import { useTranslation } from 'react-i18next';
import { useRegions } from '@/api/sites';

type Rec = { site_code?: string | null; region_id?: number | null; data?: Record<string, unknown>; refs?: { users?: Record<string, { display_name?: string }> } };

/** What a tool record shows about itself (WH-4): site, region, holder, the last movement (the day it last changed hands) and the next calibration or inspection. Read from the record; nothing new is stored. */
export function useToolFacts(r: Rec | undefined | null, lang: string) {
  const regions = useRegions().data;
  if (!r) return null;
  const d = r.data ?? {};
  const s = (k: string) => (typeof d[k] === 'string' && d[k] ? (d[k] as string) : '');
  const reg = regions?.find((x) => x.id === r.region_id);
  const holderId = s('custodian');
  return {
    equipmentNo: s('equipment_no'), name: s('name'), serial: s('serial_no'), dueKind: s('due_kind'), nextDue: s('next_due_date'), lastChecked: s('last_checked_date'), certificate: s('certificate_no'),
    site: r.site_code ?? '', region: reg ? ((lang === 'ar' && reg.name_ar) || reg.name_en) : '',
    holder: holderId ? (r.refs?.users?.[holderId]?.display_name ?? holderId) : '', lastMove: s('custody_date'),
  };
}

/** The strip under the title of a tool record: site, holder, last movement. */
export function ToolHeader({ record }: { record: Rec }) {
  const { t, i18n } = useTranslation();
  const f = useToolFacts(record, i18n.language);
  if (!f) return null;
  const cell = (k: string, v: string) => <span key={k} data-testid={`tool-hdr-${k}`}><span className="text-mute">{t(`toolLabel.${k}`)}: </span><b><bdi>{v || '—'}</bdi></b></span>;
  return (
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="tool-header" title={t('toolLabel.header_hint')}>
      {cell('site', f.site)}{cell('holder', f.holder)}{cell('last_move', f.lastMove)}
    </div>
  );
}

/** The lines of the printed tool label: name, serial, the next calibration or inspection date, the owner (holder) and the region. */
export function toolLabelLines(f: NonNullable<ReturnType<typeof useToolFacts>>, t: (k: string, o?: Record<string, unknown>) => string): string[] {
  return [
    f.name,
    f.serial ? `${t('toolLabel.serial')}: ${f.serial}` : '',
    f.nextDue ? `${f.dueKind === 'Inspection' ? t('toolLabel.inspection_due') : t('toolLabel.calibration_due')}: ${f.nextDue}` : '',
    f.holder ? `${t('toolLabel.owner')}: ${f.holder}` : '',
    [f.region, f.site].filter(Boolean).join(' · '),
  ];
}
