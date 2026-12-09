import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { setChangePreviewHandler } from '@/api/client';
import { showValue, type Change } from '@/lib/changeDiff';
import { StandardTable, type StdCol } from '@/components/StandardTable';

export const PREVIEW_KEY = 'sham.settingsPreview';
/** Personal, per browser: on unless switched off in Settings. */
export const previewOn = (): boolean => localStorage.getItem(PREVIEW_KEY) !== 'off';
const MAX_ROWS = 40;

/** Shows "what changes" before a setting is saved (spec settings-change-preview). Mount once, inside the router and i18n. */
export function ChangePreviewProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [view, setView] = useState<{ path: string; changes: Change[] } | null>(null);
  const cols: StdCol<Change>[] = [
    { id: 'setting', label: t('changePreview.setting'), w: 240, multi: true, cell: (c) => <span className="mono" title={view?.path}>{c.path.replace(/_/g, ' ')}</span>, text: (c) => c.path.replace(/_/g, ' ') },
    { id: 'before', label: t('changePreview.before'), w: 200, multi: true, cell: (c) => <span className="text-mute">{showValue(c.before)}</span>, text: (c) => showValue(c.before) },
    { id: 'after', label: t('changePreview.after'), w: 200, multi: true, cell: (c) => <span className="font-semibold">{showValue(c.after)}</span>, text: (c) => showValue(c.after) },
  ];
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const finish = useCallback((ok: boolean) => { resolver.current?.(ok); resolver.current = null; setView(null); }, []);
  useEffect(() => {
    setChangePreviewHandler((p) => (previewOn() ? new Promise<boolean>((resolve) => { resolver.current = resolve; setView(p); }) : Promise.resolve(true)));
    return () => setChangePreviewHandler(null);
  }, []);
  return (
    <>
      {children}
      <Dialog.Root open={!!view} onOpenChange={(o) => { if (!o) finish(false); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="motion-overlay fixed inset-0 z-[80] bg-scrim/60" />
          <Dialog.Content data-testid="change-preview" className="motion-panel card fixed inset-x-0 top-[8vh] z-[80] mx-auto max-h-[84vh] w-[min(720px,94vw)] space-y-3 overflow-y-auto p-5">
            <Dialog.Title className="text-lg font-bold">{t('changePreview.title')}</Dialog.Title>
            <Dialog.Description className="text-sm text-mute">{t('changePreview.note', { count: view?.changes.length ?? 0 })}</Dialog.Description>
            <StandardTable screen="change-preview" testid="change-preview-table" noun="items" chrome="minimal" cols={cols}
              rows={(view?.changes ?? []).slice(0, MAX_ROWS)} rowId={(c) => c.path} rowTestId={(c) => `change-preview-row-${c.path}`} export={false} />
            {(view?.changes.length ?? 0) > MAX_ROWS && <p className="text-xs text-mute">{t('changePreview.more', { count: (view?.changes.length ?? 0) - MAX_ROWS })}</p>}
            <div className="flex justify-end gap-2">
              <button className="btn" data-testid="change-preview-back" onClick={() => finish(false)}>{t('changePreview.back')}</button>
              <button className="btn btn-accent" data-testid="change-preview-confirm" onClick={() => finish(true)}>{t('changePreview.confirm')}</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

/** The switch in Settings: preview the changes before every save. */
export function ChangePreviewSwitch() {
  const { t } = useTranslation();
  const [on, setOn] = useState(previewOn());
  return (
    <label className="flex items-center gap-2 text-sm" title={t('changePreview.switch_hint')}>
      <input type="checkbox" data-testid="change-preview-switch" checked={on} onChange={(e) => { localStorage.setItem(PREVIEW_KEY, e.target.checked ? 'on' : 'off'); setOn(e.target.checked); }} />
      {t('changePreview.switch')}
    </label>
  );
}
