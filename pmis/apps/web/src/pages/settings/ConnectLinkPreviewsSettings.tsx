import { Link2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectLinkPreviews } from '@/api/types';
import { useConnectLinkPreviewsSettings, useSetConnectLinkPreviewsSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const domains = (v: string[] | undefined) => (v ?? []).join('\n');
const lines = (s: string) => s.split('\n').map((x) => x.trim().toLowerCase()).filter(Boolean);

/**
 * Settings > Connect > Link previews (migration 8074, contract 0.15.9876; design docs/spec/connect-link-previews.md).
 * OFF by default: while off, nothing is fetched or stored and links render as plain links. Every option of the shape
 * is editable here; a change takes a reason and a step-up and is audited (who, when, old and new value). Read-only
 * without the admin.settings right. previews_in_e2e_threads ships OFF (the owner privacy rule) and gates nothing
 * until E2E threads carry their marking.
 */
export function ConnectLinkPreviewsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectLinkPreviewsSettings(), set = useSetConnectLinkPreviewsSettings();
  const [draft, setDraft] = useState<ConnectLinkPreviews | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="lp-set-loading" />;
  const cur = q.data;
  const base: ConnectLinkPreviews = {
    enabled: cur.enabled, max_previews_per_message: cur.max_previews_per_message, fetch_timeout_ms: cur.fetch_timeout_ms,
    cache_ttl_hours: cur.cache_ttl_hours, allowed_schemes: cur.allowed_schemes, blocked_domains: cur.blocked_domains,
    allowed_domains: cur.allowed_domains, show_images: cur.show_images, previews_in_e2e_threads: cur.previews_in_e2e_threads,
  };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectLinkPreviews>) => setDraft({ ...v, ...p });
  const schemes = v.allowed_schemes ?? ['https'];
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-link-previews-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Link2 size={16} aria-hidden />{t('lp_set.title')}</h2>
        <p className="text-sm text-mute">{t('lp_set.note')}</p>
      </div>
      <label aria-label={t('lp_set.enabled')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="lp-set-enabled" disabled={ro} checked={!!v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('lp_set.enabled')}</span><span className="block text-xs text-mute">{t('lp_set.enabled_note')}</span></span>
      </label>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('lp_set.options')}</legend>
        <label className="flex items-center gap-2 text-sm">{t('lp_set.cap')}
          <input type="number" min={1} max={10} className="input w-24" data-testid="lp-set-cap" value={v.max_previews_per_message ?? 3}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ max_previews_per_message: Math.min(10, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('lp_set.cap_note')}</span></label>
        <label className="flex items-center gap-2 text-sm">{t('lp_set.timeout')}
          <input type="number" min={500} max={10000} step={100} className="input w-24" data-testid="lp-set-timeout" value={v.fetch_timeout_ms ?? 3000}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 500) patch({ fetch_timeout_ms: Math.min(10000, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('lp_set.timeout_note')}</span></label>
        <label className="flex items-center gap-2 text-sm">{t('lp_set.ttl')}
          <input type="number" min={1} max={168} className="input w-24" data-testid="lp-set-ttl" value={v.cache_ttl_hours ?? 24}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ cache_ttl_hours: Math.min(168, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('lp_set.ttl_note')}</span></label>
        <div className="flex items-center gap-4 text-sm">
          <span>{t('lp_set.schemes')}</span>
          {(['https', 'http'] as const).map((s) => (
            <label key={s} className="flex items-center gap-1">
              <input type="checkbox" data-testid={`lp-set-scheme-${s}`} checked={schemes.includes(s)}
                onChange={(e) => { const next = e.target.checked ? [...schemes, s] : schemes.filter((x) => x !== s); if (next.length) patch({ allowed_schemes: next }); }} />
              <span>{s}</span>
            </label>
          ))}
          <span className="text-xs text-mute">{t('lp_set.schemes_note')}</span>
        </div>
        <label className="block text-sm">{t('lp_set.blocked')}
          <textarea className="input mt-1 min-h-16 font-mono text-xs" data-testid="lp-set-blocked" value={domains(v.blocked_domains)}
            onChange={(e) => patch({ blocked_domains: lines(e.target.value) })} />
          <span className="block text-xs text-mute">{t('lp_set.blocked_note')}</span></label>
        <label className="block text-sm">{t('lp_set.allowed')}
          <textarea className="input mt-1 min-h-16 font-mono text-xs" data-testid="lp-set-allowed" value={domains(v.allowed_domains)}
            onChange={(e) => patch({ allowed_domains: lines(e.target.value) })} />
          <span className="block text-xs text-mute">{t('lp_set.allowed_note')}</span></label>
        <label aria-label={t('lp_set.images')} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="lp-set-images" checked={v.show_images !== false} onChange={(e) => patch({ show_images: e.target.checked })} />
          <span><span className="font-semibold">{t('lp_set.images')}</span><span className="block text-xs text-mute">{t('lp_set.images_note')}</span></span>
        </label>
        <label aria-label={t('lp_set.e2e')} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="lp-set-e2e" checked={!!v.previews_in_e2e_threads} onChange={(e) => patch({ previews_in_e2e_threads: e.target.checked })} />
          <span><span className="font-semibold">{t('lp_set.e2e')}</span><span className="block text-xs text-mute">{t('lp_set.e2e_note')}</span></span>
        </label>
      </fieldset>
      <p className="text-xs text-mute" data-testid="lp-set-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="lp-set-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="lp-set-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('lp_set.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="lp-set-dialog" title={t('lp_set.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="lp-set-confirm">{t('lp_set.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
