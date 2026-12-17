import * as Dialog from '@radix-ui/react-dialog';
import { Copy, Check, Printer, QrCode as QrIcon, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type ApiError } from '@/api/client';
import { QrCode } from '@/components/TwoFactor';
import { useToast } from '@/components/Toast';
import { Tip } from '@/components/Tip';
import { showValue } from '@/components/RegisterFields';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import type { TFunction } from 'i18next';

/** One printable label: the QR of a page address, a big code, the names in both languages and optional extra lines (owner, region, expiry, bin ...). */
export interface QrLabel { url: string; code: string; name?: string | null; name_ar?: string | null; lines?: string[]; family?: string; ref_id?: string }

/** Item 4 (ENG-5): the address a scan opens, per kind. Existing pages only, so a scan gives exactly the rights the person already has (no new door). */
export const entityLink = (kind: 'site' | 'task' | 'document' | 'company' | 'register_record' | 'warehouse_item' | 'warehouse_serial', ref: { id?: string; key?: string; code?: string; site_id?: string; doc_code?: string }, origin = window.location.origin): string => {
  switch (kind) {
    case 'site': return `${origin}/sites/${ref.id}`;
    case 'task': return `${origin}/sites/${ref.site_id}?task=${ref.id}&row=${ref.id}`;
    case 'document': return `${origin}/library/archive/${encodeURIComponent(ref.doc_code ?? '')}?site_id=${ref.site_id}&slot=${ref.id}`;
    case 'company': return `${origin}/companies/${ref.id}`;
    case 'register_record': return `${origin}/registers/${ref.key}/records/${ref.id}`;
    default: return `${origin}/warehouse?q=${encodeURIComponent(ref.code ?? '')}`;
  }
};

/** Item 4: the QR label of a register record: its first listed value as the code, the register name, the site and the state. */
export function recordLabel(def: RegisterDefinition, r: RegisterRecord, lang: string, t: TFunction, regionName?: string): QrLabel {
  const first = def.fields.find((x) => x.in_list);
  const shown = first ? showValue(first, r.data[first.code], lang, t as never) : "";
  const regName = (lang === "ar" && def.name_ar) || def.name_en;
  // tool label (tools_equipment): the equipment number as the code, the tool name, the serial number, the next calibration or inspection date, the custodian and the region
  const f = (code: string) => { const fd = def.fields.find((x) => x.code === code); const v = fd ? showValue(fd, r.data[code], lang, t as never) : ""; return v && v !== "—" ? v : ""; };
  const tool = def.register_key === "tools_equipment";
  const dueLabel = t("entity_qr.due", { date: f("next_due_date") });
  return {
    family: 'register_record', ref_id: r.id,
    url: entityLink("register_record", { key: def.register_key, id: r.id }),
    code: shown && shown !== "—" ? shown : r.id.slice(0, 8),
    name: tool ? f("name") || regName : regName,
    lines: tool
      ? [f("serial_no"), f("next_due_date") ? dueLabel : "", f("custodian"), r.site_code ?? "", regionName ?? "", r.state ?? ""].filter(Boolean)
      : [r.site_code ?? "", r.state ?? ""].filter(Boolean),
  };
}

export interface QrStrings { title: string; note: string; button_hint: string; scan: string; qr_label: (code: string) => string }

/**
 * The shared label sheet. One label is the large sheet of the site QR; several labels are a printable grid (bulk). Nothing is stored or sent: the codes
 * are drawn in the browser. `prefix` keeps the test ids (`site-qr` for the site, `entity-qr` for the others).
 */
export function QrLabelButton({ labels, prefix, strings, trigger, initialOpen = false, onClosed }: { labels: QrLabel[]; prefix: string; strings: QrStrings; trigger?: ReactNode; initialOpen?: boolean; onClosed?: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(initialOpen);
  const [signed, setSigned] = useState<QrLabel[] | null>(null);
  const shown = signed ?? labels;
  const openSheet = async (o: boolean) => {
    setOpen(o);
    if (!o || signed || !labels.some((l) => l.family && l.ref_id)) return;
    try {
      const out: QrLabel[] = [];
      for (const l of labels) {
        if (l.family && l.ref_id) {
          const r = await api.post<{ verify_path: string }>('/qr-labels/issue', { family: l.family, ref_id: l.ref_id, code: l.code });
          out.push({ ...l, url: `${window.location.origin}${r.verify_path}` });
        } else out.push(l);
      }
      setSigned(out);
    } catch { /* plain link stays; the scan door still reports unsigned */ }
  };
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const one = shown.length === 1 ? shown[0]! : null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(shown.map((l) => l.url).join('\n')); setCopied(true); setFailed(false); } catch { setFailed(true); }
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { void openSheet(o); if (!o) { setCopied(false); setFailed(false); onClosed?.(); } }}>
      <Tip text={strings.button_hint}>
        <Dialog.Trigger asChild>
          {trigger ?? <button type="button" className="btn px-2" data-testid={`${prefix}-open`} aria-label={strings.button_hint}><QrIcon size={16} /></button>}
        </Dialog.Trigger>
      </Tip>
      <Dialog.Portal>
        <Dialog.Overlay data-qr-overlay="" className="fixed inset-0 z-[80] bg-scrim/60" />
        <Dialog.Content data-testid={`${prefix}-dialog`} aria-describedby={undefined} className="card fixed inset-x-0 top-[6vh] z-[80] mx-auto max-h-[88vh] w-[min(640px,94vw)] space-y-3 overflow-auto p-5">
          <div className="flex items-start gap-2">
            <Dialog.Title className="flex-1 text-lg font-bold">{strings.title}</Dialog.Title>
            <Tip text={t('siteqr.close')}><Dialog.Close asChild><button type="button" className="btn px-2" aria-label={t('siteqr.close')} data-testid={`${prefix}-close`}><X size={16} /></button></Dialog.Close></Tip>
          </div>
          <p className="text-sm text-mute">{strings.note}</p>
          {one ? (
            <div data-qr-sheet="" data-testid={`${prefix}-sheet`} className="flex flex-wrap items-center justify-center gap-6 rounded-md border border-line bg-white p-5 text-black">
              <QrCode value={one.url} label={strings.qr_label(one.code)} />
              <div className="min-w-0 max-w-[22rem] space-y-1">
                <div className="mono text-3xl font-bold" dir="ltr" data-testid={`${prefix}-code`}>{one.code}</div>
                {one.name && <div className="text-xl font-semibold"><bdi>{one.name}</bdi></div>}
                {one.name_ar && <div className="text-xl" dir="rtl" lang="ar"><bdi>{one.name_ar}</bdi></div>}
                {(one.lines ?? []).map((l, i) => <div key={i} className="text-sm" data-testid={`${prefix}-line`}>{l}</div>)}
                <div className="pt-2 text-sm">{strings.scan}</div>
                <div className="break-all text-xs" dir="ltr" data-testid={`${prefix}-url`}>{one.url}</div>
              </div>
            </div>
          ) : (
            <div data-qr-sheet="" data-testid={`${prefix}-sheet`} className="grid grid-cols-2 gap-3 rounded-md border border-line bg-white p-3 text-black">
              {shown.map((l, i) => (
                <div key={`${l.url}-${i}`} data-testid={`${prefix}-label`} className="flex items-center gap-3 break-inside-avoid rounded border border-line p-2">
                  <QrCode value={l.url} label={strings.qr_label(l.code)} />
                  <div className="min-w-0 space-y-0.5">
                    <div className="mono text-lg font-bold" dir="ltr">{l.code}</div>
                    {l.name && <div className="truncate text-sm"><bdi>{l.name}</bdi></div>}
                    {l.name_ar && <div className="truncate text-sm" dir="rtl" lang="ar"><bdi>{l.name_ar}</bdi></div>}
                    {(l.lines ?? []).map((x, j) => <div key={j} className="text-xs">{x}</div>)}
                  </div>
                </div>))}
            </div>
          )}
          {failed && <p role="alert" className="text-sm text-lateInk">{t('siteqr.copy_failed')}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Tip text={t('entity_qr.copy_hint')}><button type="button" className="btn" data-testid={`${prefix}-copy`} onClick={() => void copy()}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? t('siteqr.copied') : t('siteqr.copy')}</button></Tip>
            <Tip text={t('siteqr.print_hint')}><button type="button" className="btn btn-accent" data-testid={`${prefix}-print`} onClick={() => window.print()}><Printer size={16} />{t('siteqr.print')}</button></Tip>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** One label (or many) for a record that is not a site: company, register record, warehouse item or serial. */
export function EntityQrButton({ labels, trigger, testid = 'entity-qr', initialOpen, onClosed }: { labels: QrLabel[]; trigger?: ReactNode; testid?: string; initialOpen?: boolean; onClosed?: () => void }) {
  const { t } = useTranslation();
  return (
    <QrLabelButton labels={labels} prefix={testid} trigger={trigger} initialOpen={initialOpen} onClosed={onClosed}
      strings={{ title: labels.length === 1 ? t('entity_qr.title', { code: labels[0]!.code }) : t('entity_qr.title_many', { count: labels.length }), note: t('entity_qr.note'), button_hint: t('entity_qr.button_hint'), scan: t('entity_qr.scan'), qr_label: (code) => t('entity_qr.qr_label', { code }) }} />
  );
}

/** Item 4: one label per serial number of a serial-tracked item (read from the item's serial list when pressed). */
export function SerialLabelsButton({ item }: { item: { id: string; code: string; name_en?: string | null; name_ar?: string | null } }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [labels, setLabels] = useState<QrLabel[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try {
      const r = await api.get<{ items: { id: string; serial_no: string; status?: string | null; site_code?: string | null }[]; truncated: boolean }>(`/warehouse/items/${item.id}/serials`);
      if (r.items.length === 0) { toast(t('entity_qr.no_serials'), 'err'); return; }
      if (r.truncated) toast(t('entity_qr.serials_truncated'), 'err');
      setLabels(r.items.map((x) => ({ family: 'warehouse_serial', ref_id: x.id, url: entityLink('warehouse_serial', { code: x.serial_no }), code: x.serial_no, name: item.name_en, name_ar: item.name_ar, lines: [item.code, x.site_code ?? ''].filter(Boolean) })));
    } catch (e) { toast((e as ApiError).message, 'err'); } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className="btn" disabled={busy} data-testid={`wh-serial-labels-${item.code}`} onClick={() => void load()}>{t('entity_qr.serial_labels')}</button>
      {labels && <EntityQrButton testid="serial-qr" labels={labels} initialOpen onClosed={() => setLabels(null)} trigger={<span hidden />} />}
    </>
  );
}
