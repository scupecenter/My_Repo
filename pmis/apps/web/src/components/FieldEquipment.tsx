import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterRecord } from '@/api/types';
import { scanMessageKey, scanTarget, type ScanResult } from '@/lib/scanTarget';
import { ScanButton } from './ScanButton';

type Person = { id: string; display_name: string };
type Data = { equipment_no?: string; name?: string; serial_no?: string; equipment_status?: string; custodian?: Person | null };
const dataOf = (r: RegisterRecord): Data => r.data as Data;

/**
 * Field mode > Equipment: find a Tools and Equipment record by scanning its label (or typing the code) in the copy kept on this device, then check it out to
 * yourself or check it in to the store. The action waits in the queue like the snag actions; the server decides when it is sent (see lib/fieldSync.ts).
 */
export function FieldEquipment({ records, meId, pending, onAct }: {
  records: RegisterRecord[];
  meId: string | undefined;
  pending: (recordId: string) => number;
  onAct: (rec: RegisterRecord, op: 'check_out' | 'check_in', code: string) => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [res, setRes] = useState<ScanResult<RegisterRecord> | null>(null);
  const cands = useMemo(() => records.map((r) => ({ code: dataOf(r).equipment_no ?? '', aliases: dataOf(r).serial_no ? [dataOf(r).serial_no!] : [], record: r })), [records]);
  const resolve = (raw: string) => { setCode(raw); setRes(raw.trim() ? scanTarget(raw, cands) : null); };
  const msg = res ? scanMessageKey(res) : null;
  const shown = res?.kind === 'match' ? [res.record] : res?.kind === 'ambiguous' ? res.records : [];
  return (
    <section className="card space-y-3 p-4" data-testid="field-equipment">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('field.equipment_title')}</h2>
        <ScanButton testId="field-eq-scan" onScan={resolve} />
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); resolve(code); }}>
        <input className="input flex-1" dir="ltr" aria-label={t('field.equipment_code')} placeholder={t('field.equipment_code')} data-testid="field-eq-code" value={code} onChange={(e) => { setCode(e.target.value); setRes(null); }} />
        <button type="submit" className="btn" data-testid="field-eq-find">{t('field.equipment_find')}</button>
      </form>
      {msg && <p role="status" className="text-sm text-waitInk" data-testid="field-eq-msg">{t(msg)}</p>}
      {shown.map((r) => {
        const d = dataOf(r);
        const mine = !!d.custodian && d.custodian.id === meId;
        const n = pending(r.id);
        return (
          <article key={r.id} className="space-y-2 border-t border-line pt-2" data-testid="field-eq-record">
            <div className="flex flex-wrap items-center gap-2">
              <b className="mono">{d.equipment_no}</b><span>{d.name}</span>
              {d.equipment_status && <span className="chip bg-card text-ink">{d.equipment_status}</span>}
              {n > 0 && <span className="chip bg-waitBg text-waitInk">{t('field.pending', { count: n })}</span>}
            </div>
            <p className="text-sm text-mute" data-testid="field-eq-holder">{d.custodian ? t('field.equipment_holder', { name: d.custodian.display_name }) : t('field.equipment_nobody')}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-accent" data-testid="field-eq-out" disabled={mine} onClick={() => onAct(r, 'check_out', code)}>{t('field.equipment_out')}</button>
              <button type="button" className="btn" data-testid="field-eq-in" disabled={!d.custodian} onClick={() => onAct(r, 'check_in', code)}>{t('field.equipment_in')}</button>
            </div>
          </article>
        );
      })}
      {records.length === 0 && <p className="text-sm text-mute">{t('field.equipment_none')}</p>}
    </section>
  );
}
