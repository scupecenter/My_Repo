import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAskSettings, useSetAskSettings } from '@/api/ask';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const TIERS = ['deterministic', 'local_model'] as const;
type Tier = (typeof TIERS)[number];
const asTier = (v: string | undefined): Tier => (v === 'local_model' ? 'local_model' : 'deterministic');

type Draft = { enabled: boolean; tier: Tier; audit_all: boolean; confirm_query: boolean; model_endpoint: string; max_question_chars: number; daily_questions_per_user: number; require_citations: boolean; answer_language: 'auto' | 'ar' | 'en' };

/**
 * Settings > Screens > Ask (N-140 stage A, migration 3210, contract 0.15.3210): the guarded setting `ask.features`, off by
 * default. Saved through the audited door with a reason and If-Match (audit `ask_features_update`); only a System Admin (or
 * an all-regions delegate of admin.settings) may save - everyone else reads. `tier` and `model_endpoint` are the study's
 * stage-B shape and stay inert while the tier is deterministic; the endpoint accepts https only.
 */
export function AskSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAskSettings();
  const set = useSetAskSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="ask-settings-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur: Draft = draft ?? {
    enabled: s.enabled,
    tier: asTier(s.tier),
    audit_all: s.audit_all,
    confirm_query: s.confirm_query,
    model_endpoint: s.model_endpoint ?? '',
    max_question_chars: s.max_question_chars ?? 2000,
    daily_questions_per_user: s.daily_questions_per_user ?? 100,
    require_citations: s.require_citations !== false,
    answer_language: s.answer_language ?? 'auto',
  };
  const can = s.can_edit;
  const changed =
    cur.enabled !== s.enabled || cur.tier !== asTier(s.tier) || cur.audit_all !== s.audit_all || cur.confirm_query !== s.confirm_query || cur.model_endpoint !== (s.model_endpoint ?? '') || cur.max_question_chars !== (s.max_question_chars ?? 2000) || cur.daily_questions_per_user !== (s.daily_questions_per_user ?? 100) || cur.require_citations !== (s.require_citations !== false) || cur.answer_language !== (s.answer_language ?? 'auto');
  const body = (reason: string) => ({
    enabled: cur.enabled,
    tier: cur.tier,
    audit_all: cur.audit_all,
    confirm_query: cur.confirm_query,
    model_endpoint: cur.model_endpoint.trim() === '' ? null : cur.model_endpoint.trim(),
    max_question_chars: cur.max_question_chars,
    daily_questions_per_user: cur.daily_questions_per_user,
    require_citations: cur.require_citations,
    answer_language: cur.answer_language,
    reason,
  });
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="ask-settings">
      <legend className="px-1 text-sm font-semibold">{t('ask.title')}</legend>
      <p className="text-xs text-mute">{t('ask.settings_note')}</p>
      <p className="mono text-xs text-mute" data-testid="ask-settings-version">{t('scopeMatch.version', { version: s.version })}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="ask-settings-enabled" checked={cur.enabled} onChange={(e) => setDraft({ ...cur, enabled: e.target.checked })} />
        {t('ask.enabled')}
      </label>
      <label className="block text-sm">
        {t('ask.tier')}
        <select className="input mt-1 w-56" disabled={!can} data-testid="ask-settings-tier" value={cur.tier} onChange={(e) => setDraft({ ...cur, tier: asTier(e.target.value) })}>
          {TIERS.map((d) => (
            <option key={d} value={d}>{t(`ask.tier_${d}`)}</option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="ask-settings-audit" checked={cur.audit_all} onChange={(e) => setDraft({ ...cur, audit_all: e.target.checked })} />
        {t('ask.audit_all')}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="ask-settings-confirm" checked={cur.confirm_query} onChange={(e) => setDraft({ ...cur, confirm_query: e.target.checked })} />
        {t('ask.confirm_query')}
      </label>
      <label className="block text-sm">
        {t('ask.model_endpoint')}
        <input className="input mt-1 w-full max-w-md" dir="ltr" disabled={!can} data-testid="ask-settings-endpoint" value={cur.model_endpoint} placeholder="https://…" onChange={(e) => setDraft({ ...cur, model_endpoint: e.target.value })} />
      </label>
      <label className="block text-sm">
        {t('ask.max_question_chars')}
        <input type="number" min={50} max={2000} className="input mt-1 w-32" disabled={!can} data-testid="ask-settings-max-question" value={cur.max_question_chars} onChange={(e) => setDraft({ ...cur, max_question_chars: Number(e.target.value) })} />
      </label>
      <label className="block text-sm">
        {t('ask.daily_questions_per_user')}
        <input type="number" min={0} max={1000} className="input mt-1 w-32" disabled={!can} data-testid="ask-settings-daily-cap" value={cur.daily_questions_per_user} onChange={(e) => setDraft({ ...cur, daily_questions_per_user: Number(e.target.value) })} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="ask-settings-require-citations" checked={cur.require_citations} onChange={(e) => setDraft({ ...cur, require_citations: e.target.checked })} />
        {t('ask.require_citations')}
      </label>
      <label className="block text-sm">
        {t('ask.answer_language')}
        <select className="input mt-1 w-56" disabled={!can} data-testid="ask-settings-language" value={cur.answer_language} onChange={(e) => setDraft({ ...cur, answer_language: e.target.value as Draft['answer_language'] })}>
          <option value="auto">{t('ask.language_auto')}</option>
          <option value="ar">{t('ask.language_ar')}</option>
          <option value="en">{t('ask.language_en')}</option>
        </select>
      </label>
      {!can && <p className="text-sm text-mute" data-testid="ask-settings-read-only">{t('tstd.settings_read_only')}</p>}
      {can && (
        <>
          <UnsavedGuard
            scope="settings"
            dirty={draft !== null && changed}
            needsReason
            label={t('ui.guard_settings')}
            onSave={(reason) =>
              new Promise<boolean>((res) =>
                set.mutate({ version: s.version, body: body(reason) }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }),
              )
            }
          />
          <button className="btn btn-accent" data-testid="ask-settings-save" disabled={draft === null || !changed} onClick={() => setOpen(true)}>
            {t('scopeMatch.save')}
          </button>
        </>
      )}
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="ask-settings-dialog"
          title={t('ask.title')}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: body(reason) },
              { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } },
            )
          }
        />
      )}
    </fieldset>
  );
}
