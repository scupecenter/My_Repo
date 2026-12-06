import { X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useScanEverywhereSwitch } from '@/api/scanEverywhere';
import { useWhItems } from '@/api/warehouse';
import { scanCode, scanTarget, type ScanCandidate } from '@/lib/scanTarget';
import { ScanButton } from './ScanButton';
import { Tip } from './Tip';

/** One place a scanned code can open. */
interface Target { title: string; href: string }

/** A link of this application becomes the path to open; a link of another site is never followed. */
export const ownPath = (raw: string): string | null => {
  try {
    const u = new URL(raw.trim());
    if (u.origin !== window.location.origin) return null;
    return u.pathname + u.search;
  } catch { return null; }
};

/**
 * Item 3 (0.15.1485): the top-bar Scan button. The camera read resolves on the device through the shared scanTarget helper: a link of
 * this application opens its page; an exact code match opens the record (ANT-9 never offers ANT-900); several matches offer a chooser;
 * no match says so and suggests syncing. Off while the scan.everywhere switch is off.
 */
export function GlobalScanButton() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const sw = useScanEverywhereSwitch();
  const on = !!sw.data?.enabled;
  const items = useWhItems({ q: '', include_inactive: false }, on);
  const [choices, setChoices] = useState<Target[] | null>(null);
  const [notFound, setNotFound] = useState<string | null>(null);
  if (!on) return null;
  const candidates: ScanCandidate<Target>[] = (items.data?.items ?? []).map((it) => ({
    code: it.code,
    record: { title: `${it.code} - ${it.name_en ?? ''}`.replace(/ - $/, ''), href: `/warehouse?q=${encodeURIComponent(it.code)}` },
  }));
  const onScan = (raw: string) => {
    const path = ownPath(raw);
    if (path) { nav(path); return; }
    const r = scanTarget(raw, candidates);
    if (r.kind === 'match') nav(r.record.href);
    else if (r.kind === 'ambiguous') setChoices(r.records);
    else setNotFound(r.code);
  };
  return (
    <>
      <ScanButton testId="global-scan" onScan={onScan} />
      {choices && (
        <div role="dialog" aria-modal="true" aria-label={t('scan.ambiguous')} data-testid="global-scan-ambiguous" className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <div className="card w-full max-w-md space-y-2 p-3">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t('scan.ambiguous')}</h3>
              <Tip text={t('scan.close')}><button type="button" className="btn" aria-label={t('scan.close')} data-testid="global-scan-ambiguous-close" onClick={() => setChoices(null)}><X size={16} aria-hidden /></button></Tip>
            </div>
            <ul className="space-y-1">
              {choices.map((c) => (
                <li key={c.href}><button type="button" className="btn w-full justify-start" data-testid={`global-scan-choice-${encodeURIComponent(c.href)}`} onClick={() => { setChoices(null); nav(c.href); }}>{c.title}</button></li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {notFound !== null && (
        <div role="dialog" aria-modal="true" aria-label={t('scan.button')} data-testid="global-scan-notfound" className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4">
          <div className="card w-full max-w-md space-y-2 p-3">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold">{t('scan.button')}</h3>
              <Tip text={t('scan.close')}><button type="button" className="btn" aria-label={t('scan.close')} data-testid="global-scan-notfound-close" onClick={() => setNotFound(null)}><X size={16} aria-hidden /></button></Tip>
            </div>
            <p role="alert" className="text-sm text-lateInk" data-testid="global-scan-notfound-msg">{t('scan.not_found')}</p>
            <p className="mono text-xs text-mute" data-testid="global-scan-notfound-code">{scanCode(notFound)}</p>
          </div>
        </div>
      )}
    </>
  );
}
