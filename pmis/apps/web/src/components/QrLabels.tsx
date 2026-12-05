import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQrLabels } from '@/api/qrLabels';
import { QrLabelButton } from '@/components/QrLabel';
import { ScanButton } from '@/components/ScanButton';
import type { RegisterDefinition, RegisterRecord, WarehouseItem } from '@/api/types';
import { recordName } from '@/lib/recordTemplate';

/** The page a scan of a warehouse item opens: the Items tab filtered on its code. */
export const warehouseItemLink = (code: string, origin = window.location.origin) => `${origin}/warehouse?q=${encodeURIComponent(code)}`;
/** The page a scan of a register record opens: the record's own page. */
export const registerRecordLink = (key: string, id: string, origin = window.location.origin) => `${origin}/registers/${encodeURIComponent(key)}/records/${encodeURIComponent(id)}`;

/**
 * What a scan means. A code of this application (same address) opens its page; anything else (a barcode, a serial, an item code) is a search word and is
 * returned as text for the caller to use. Another site's address is never followed.
 */
export function scanTarget(value: string, origin = window.location.origin): { path: string } | { text: string } {
  const v = value.trim();
  try {
    const u = new URL(v);
    if (u.origin === origin) return { path: `${u.pathname}${u.search}` };
  } catch { /* not an address: a plain code */ }
  return { text: v };
}

/** Warehouse item label (an icon button on the row). Shown only when the setting is on and covers warehouse items. */
export function WarehouseItemQr({ item }: { item: Pick<WarehouseItem, 'code' | 'name_en' | 'name_ar'> }) {
  const { t } = useTranslation();
  const q = useQrLabels().data;
  if (!q?.enabled || !q.warehouse_items) return null;
  return (
    <QrLabelButton prefix={`wh-qr-${item.code}`} link={warehouseItemLink(item.code)} code={item.code} size={q.size}
      names={q.show_names ? [{ text: item.name_en ?? '' }, { text: item.name_ar ?? '', rtl: true }] : []}
      strings={{ title: t('qrlabel.item_title', { code: item.code }), note: t('qrlabel.item_note'), qrLabel: t('qrlabel.item_qr', { code: item.code }), scan: t('qrlabel.item_scan'), hint: t('qrlabel.item_hint') }} />
  );
}

/** Label of a register record (tools and equipment by default). Shown only when the setting is on and lists this register. */
export function RegisterRecordQr({ def, record }: { def: Pick<RegisterDefinition, 'register_key' | 'name_en' | 'name_ar' | 'fields'>; record: Pick<RegisterRecord, 'id' | 'data' | 'site_code'> }) {
  const { t, i18n } = useTranslation();
  const q = useQrLabels().data;
  if (!q?.enabled || !q.register_keys.includes(def.register_key)) return null;
  const reg = (i18n.language === 'ar' && def.name_ar) || def.name_en;
  const label = recordName(def, record);
  return (
    <QrLabelButton prefix="reg-qr" link={registerRecordLink(def.register_key, record.id)} code={record.site_code ?? record.id.slice(0, 8)} size={q.size}
      names={q.show_names ? [{ text: reg }, { text: label }] : []}
      strings={{ title: t('qrlabel.rec_title', { name: reg }), note: t('qrlabel.rec_note'), qrLabel: t('qrlabel.rec_qr', { name: reg }), scan: t('qrlabel.rec_scan'), hint: t('qrlabel.rec_hint') }} />
  );
}

/** Scan-to-open on a register list: a code of this application opens its record page; any other text is not followed (it is shown to the caller). */
export function RegisterScanOpen({ registerKey, onText }: { registerKey: string; onText?: (text: string) => void }) {
  const q = useQrLabels().data;
  const nav = useNavigate();
  if (!q?.enabled || !q.register_keys.includes(registerKey)) return null;
  return <ScanButton testId="reg-qr-scan" onScan={(v) => { const r = scanTarget(v); if ('path' in r) nav(r.path); else onText?.(r.text); }} />;
}
