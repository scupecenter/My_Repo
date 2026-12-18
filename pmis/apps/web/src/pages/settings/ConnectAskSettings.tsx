import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectAsk } from '@/api/types';
import { useConnectAskSettings, useSetConnectAskSettings } from '@/api/ask';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Connect > Ask (migration 8080, contract 0.15.9881; design docs/spec/connect-ask.md).
 * OFF by default: while off, no Ask entry shows and no question is processed. Every option of the shape is editable
 * here; a change takes a reason and a step-up and is audited (who, when, old and new value). Read-only without the
 * admin.settings right. Ask is read-only over the registers, permission-scoped to the asker, and every question and
 * answer is an audit row; the scope is the modules listed here, never a hidden failure. AI/Ask independence:
 * the Ask module's own switch and daily cap (Settings > Ask) govern whenever it is present; the enabled/cap
 * values here are the surface fallback only, while retention/share/scope are this surface's own settings.
 */
export function ConnectAskSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectAskSettings(), set = useSetConnectAskSettings();
  const [draft, setDraft] = useState<ConnectAsk | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="ask-set-loading" />;
  const cur = q.data;
  const base: ConnectAsk = {
    enabled: cur.enabled,
    daily_questions_per_user: cur.daily_questions_per_user,
    conversation_retention_days: cur.conversation_retention_days,
    allow_share_to_thread: cur.allow_share_to_thread,
    modules_in_scope: cur.modules_in_scope,
  };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectAsk>) => setDraft({ ...v, ...p });
  const modules = v.modules_in_scope ?? [];
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-ask-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Sparkles size={16} aria-hidden />{t('ask_set.title')}</h2>
        <p className="text-sm text-mute">{t('ask_set.note')}</p>
      </div>
      <label aria-label={t('ask_set.enabled')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="ask-set-enabled" disabled={ro} checked={!!v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('ask_set.enabled')}</span><span className="block text-xs text-mute">{t('ask_set.enabled_note')}</span></span>
      </label>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('ask_set.options')}</legend>
        <label className="flex items-center gap-2 text-sm">{t('ask_set.cap')}
          <input type="number" min={1} max={1000} className="input w-28" data-testid="ask-set-cap" value={v.daily_questions_per_user ?? 100}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ daily_questions_per_user: Math.min(1000, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('ask_set.cap_note')}</span></label>
        <label className="flex items-center gap-2 text-sm">{t('ask_set.retention')}
          <input type="number" min={1} max={365} className="input w-28" data-testid="ask-set-retention" value={v.conversation_retention_days ?? 90}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ conversation_retention_days: Math.min(365, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('ask_set.retention_note')}</span></label>
        <label aria-label={t('ask_set.share')} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="ask-set-share" checked={v.allow_share_to_thread !== false} onChange={(e) => patch({ allow_share_to_thread: e.target.checked })} />
          <span><span className="font-semibold">{t('ask_set.share')}</span><span className="block text-xs text-mute">{t('ask_set.share_note')}</span></span>
        </label>
        <div className="space-y-1">
          <p className="text-sm font-semibold">{t('ask_set.modules')}</p>
          <p className="text-xs text-mute">{t('ask_set.modules_note')}</p>
          <div className="flex flex-wrap gap-1" data-testid="ask-set-modules">
            {modules.map((m) => (
              <span key={m} className="chip gap-1 bg-card2 text-ink" data-testid={`ask-set-module-${m}`}>
                {m}
                <button type="button" className="text-lateInk" aria-label={t('ask_set.module_drop', { module: m })} data-testid={`ask-set-module-drop-${m}`}
                  onClick={() => patch({ modules_in_scope: modules.filter((x) => x !== m) })}>×</button>
              </span>
            ))}
          </div>
        </div>
      </fieldset>
      <p className="text-xs text-mute" data-testid="ask-set-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="ask-set-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="ask-set-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('ask_set.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ask-set-dialog" title={t('ask_set.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="ask-set-confirm">{t('ask_set.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
