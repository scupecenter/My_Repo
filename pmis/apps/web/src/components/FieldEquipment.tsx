import { LogIn, LogOut, Search } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScanButton } from '@/components/ScanButton';
import type { CustodyMode } from '@/lib/fieldEquipment';

export interface EquipmentItem { id: string; equipment_no: string; name: string; serial_no?: string | null; status?: string | null; custodian?: string | null }

/** Match a scanned or typed text to an item: the equipment number or the serial number, exact (ignoring case) first, then the start of the number. */
export function matchEquipment(items: EquipmentItem[], text: string): EquipmentItem | null {
  const q = text.trim().toLowerCase();
  if (!q) return null;
  const keys = (i: EquipmentItem) => [i.equipment_no, i.serial_no ?? ''].map((x) => x.toLowerCase()).filter(Boolean);
  return items.find((i) => keys(i).includes(q)) ?? items.find((i) => keys(i).some((k) => k.startsWith(q))) ?? null;
}

/**
 * Field mode, Equipment tab (WH-5, contract 0.15.1597): find a tool by scanning or typing its equipment number (or serial number) and check it out to yourself or check
 * it in to the store. The change is queued like a snag photo and sent when there is a connection through the register's own endpoints, so the register rules and the
 * approval levels apply as for a change made online. Nothing here is a permission.
 */
export function FieldEquipment({ items, me, onQueue }: { items: EquipmentItem[]; me: string; onQueue: (item: EquipmentItem, mode: CustodyMode) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [found, setFound] = useState<EquipmentItem | null>(null);
  const [miss, setMiss] = useState(false);
  const find = (text: string) => {
    const it = matchEquipment(items, text);
    setFound(it); setMiss(!it); if (it) setCode('');
  };
  const go = async (mode: CustodyMode) => { if (found && await onQueue(found, mode)) setFound(null); };
  const heldByMe = !!found && found.custodian === me;
  return (
    <section className="card space-y-3 p-4" data-testid="field-equipment">
      <h2 className="font-bold">{t('fieldEquip.title')}</h2>
      <p className="text-sm text-mute">{t('fieldEquip.note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" dir="ltr" placeholder={t('fieldEquip.code')} aria-label={t('fieldEquip.code')} data-testid="field-equip-code" value={code} onChange={(e) => { setCode(e.target.value); setMiss(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); find(code); } }} />
        <button type="button" className="btn" aria-label={t('fieldEquip.find')} data-testid="field-equip-find" onClick={() => find(code)}><Search size={14} aria-hidden /></button>
        <ScanButton testId="field-equip-scan" onScan={find} />
      </div>
      {items.length === 0 && <p className="text-sm text-mute" data-testid="field-equip-none">{t('fieldEquip.none')}</p>}
      {miss && <p role="alert" className="text-sm text-lateInk" data-testid="field-equip-miss">{t('fieldEquip.no_item')}</p>}
      {found && (
        <div className="space-y-2 border-t border-line pt-2" data-testid="field-equip-found">
          <p className="text-sm"><span className="mono" dir="ltr">{found.equipment_no}</span> <bdi>{found.name}</bdi></p>
          <p className="text-sm text-mute" data-testid="field-equip-state">{heldByMe ? t('fieldEquip.held_by_me') : found.custodian ? t('fieldEquip.held_by_other') : t('fieldEquip.not_held')}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-accent" data-testid="field-equip-out" onClick={() => void go('out')}><LogOut size={14} aria-hidden />{t('fieldEquip.check_out')}</button>
            <button type="button" className="btn" data-testid="field-equip-in" onClick={() => void go('in')}><LogIn size={14} aria-hidden />{t('fieldEquip.check_in')}</button>
          </div>
        </div>
      )}
    </section>
  );
}
