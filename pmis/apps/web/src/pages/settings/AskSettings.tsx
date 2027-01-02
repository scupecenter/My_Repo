import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { INITIATION_TOPICS, normalizeAskExperience, normalizeAskExtensions, normalizeInitiationAsk, useAskSettings, useSetAskSettings, type AskExperience, type AskExtensions, type AskSurface, type AskVisibility, type InitiationAskSettings } from '@/api/ask';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

const TIERS = ['deterministic', 'local_model'] as const;
type Tier = (typeof TIERS)[number];
const asTier = (v: string | undefined): Tier => (v === 'local_model' ? 'local_model' : 'deterministic');

type Draft = { enabled: boolean; tier: Tier; audit_all: boolean; confirm_query: boolean; max_question_chars: number; daily_questions_per_user: number; require_citations: boolean; answer_language: 'auto' | 'ar' | 'en'; extensions: AskExtensions; experience: AskExperience; initiation: InitiationAskSettings };

/**
 * Settings > Screens > Ask (N-140 stage A, migration 3210, contract 0.15.3210): the guarded setting `ask.features`, off by
 * default. Saved through the audited door with a reason and If-Match (audit `ask_features_update`); only a System Admin (or
 * an all-regions delegate of admin.settings) may save - everyone else reads. The local_model tier
 * reaches a model only through the AI system (3240); Ask holds no model endpoint. Extensions
 * (multi-step, compare, report, convert, glossary, save/share, research) are off by default.
 */
export function AskSettings() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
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
    max_question_chars: s.max_question_chars ?? 2000,
    daily_questions_per_user: s.daily_questions_per_user ?? 100,
    require_citations: s.require_citations !== false,
    answer_language: s.answer_language ?? 'auto',
    extensions: normalizeAskExtensions((s as { extensions?: AskExtensions }).extensions),
    experience: normalizeAskExperience((s as { experience?: AskExperience }).experience),
    initiation: normalizeInitiationAsk((s as { initiation?: InitiationAskSettings }).initiation),
  };
  const can = s.can_edit;
  const changed =
    cur.enabled !== s.enabled || cur.tier !== asTier(s.tier) || cur.audit_all !== s.audit_all || cur.confirm_query !== s.confirm_query || JSON.stringify(cur.extensions) !== JSON.stringify(normalizeAskExtensions((s as { extensions?: AskExtensions }).extensions)) || JSON.stringify(cur.experience) !== JSON.stringify(normalizeAskExperience((s as { experience?: AskExperience }).experience)) || cur.max_question_chars !== (s.max_question_chars ?? 2000) || cur.daily_questions_per_user !== (s.daily_questions_per_user ?? 100) || cur.require_citations !== (s.require_citations !== false) || cur.answer_language !== (s.answer_language ?? 'auto') || JSON.stringify(cur.initiation) !== JSON.stringify(normalizeInitiationAsk((s as { initiation?: InitiationAskSettings }).initiation));
  const body = (reason: string) => ({
    enabled: cur.enabled,
    tier: cur.tier,
    audit_all: cur.audit_all,
    confirm_query: cur.confirm_query,
    extensions: cur.extensions as unknown as Record<string, unknown>,
    experience: cur.experience,
    max_question_chars: cur.max_question_chars,
    daily_questions_per_user: cur.daily_questions_per_user,
    require_citations: cur.require_citations,
    answer_language: cur.answer_language,
    initiation: cur.initiation,
    reason,
  });
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="ask-settings">
      <legend className="px-1 text-sm font-semibold">{t('ask.title')}</legend>
      <p><Link className="underline" to="/ai/governance">AI governance, quality, monitoring and security</Link></p>
      <p className="text-xs text-mute">{t('ask.settings_note')}</p>
      <p className="mono text-xs text-mute" data-testid="ask-settings-version">{t('scopeMatch.version', { version: s.version })}</p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="ask-settings-enabled" checked={cur.enabled} onChange={(e) => setDraft({ ...cur, enabled: e.target.checked })} />
        {t('ask.enabled')}
      </label>
      <label className="block text-sm">
        {t('ask.tier')}
        <Select className="input mt-1 w-56" disabled={!can} data-testid="ask-settings-tier" value={cur.tier} onChange={(e) => setDraft({ ...cur, tier: asTier(e.target.value) })}>
          {TIERS.map((d) => (
            <option key={d} value={d}>{t(`ask.tier_${d}`)}</option>
          ))}
        </Select>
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
        <Select className="input mt-1 w-56" disabled={!can} data-testid="ask-settings-language" value={cur.answer_language} onChange={(e) => setDraft({ ...cur, answer_language: e.target.value as Draft['answer_language'] })}>
          <option value="auto">{t('ask.language_auto')}</option>
          <option value="ar">{t('ask.language_ar')}</option>
          <option value="en">{t('ask.language_en')}</option>
        </Select>
      </label>
      <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="ask-settings-extensions">
        <legend className="px-1 text-sm font-semibold">{t('ask.extensions_title')}</legend>
        {(['multi_step', 'compare', 'report_from_chat', 'convert', 'glossary', 'save_share', 'research', 'writing', 'voice'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid={`ask-settings-ext-${k}`} checked={cur.extensions[k].enabled}
              onChange={(e) => setDraft({ ...cur, extensions: { ...cur.extensions, [k]: { ...cur.extensions[k], enabled: e.target.checked } } })} />
            {t(`ask.ext_${k}`)}
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="ask-settings-ext-allow-share" checked={cur.extensions.save_share.allow_share}
            onChange={(e) => setDraft({ ...cur, extensions: { ...cur.extensions, save_share: { ...cur.extensions.save_share, allow_share: e.target.checked } } })} />
          {t('ask.ext_allow_share')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="ask-settings-ext-allow-external-share" checked={cur.extensions.save_share.allow_external_share}
            onChange={(e) => setDraft({ ...cur, extensions: { ...cur.extensions, save_share: { ...cur.extensions.save_share, allow_external_share: e.target.checked } } })} />
          {t('ask.ext_allow_external_share')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="ask-settings-ext-research-external" checked={cur.extensions.research.allow_external}
            onChange={(e) => setDraft({ ...cur, extensions: { ...cur.extensions, research: { ...cur.extensions.research, allow_external: e.target.checked } } })} />
          {t('ask.ext_research_external')}
        </label>
      </fieldset>
      <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="ask-settings-initiation">
        <legend className="px-1 text-sm font-semibold">{ar ? 'مساعد تأسيس المشروع' : 'Project-initiation assistant'}</legend>
        <p className="text-xs text-mute">{ar
          ? 'مقترحات مسودة فقط في كل موضوع تأسيس؛ لا إدخال رسمي إلا باعتماد مخول وعبر مالك السجل. مطفأ افتراضياً.'
          : 'Draft proposals only in every initiation topic; official entry only on authorised approval, through the record owner. Off by default.'}</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="ask-settings-initiation-enabled" checked={cur.initiation.enabled}
            onChange={(e) => setDraft({ ...cur, initiation: { ...cur.initiation, enabled: e.target.checked } })} />
          {ar ? 'مفعّل' : 'Enabled'}
        </label>
        <div className="flex flex-wrap gap-3">
          {INITIATION_TOPICS.map((topic) => (
            <label key={topic} className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={!can} data-testid={`ask-settings-initiation-topic-${topic}`}
                checked={cur.initiation.topics_enabled.includes(topic)}
                onChange={(e) => setDraft({ ...cur, initiation: { ...cur.initiation,
                  topics_enabled: e.target.checked
                    ? [...cur.initiation.topics_enabled, topic]
                    : cur.initiation.topics_enabled.filter((x) => x !== topic) } })} />
              {topic}
            </label>
          ))}
        </div>
        {(['require_evidence', 'require_diff_preview', 'separate_copied_inferred', 'review_required',
          'idempotency_required', 'undo_before_approval', 'audit_enabled'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid={`ask-settings-initiation-${k}`} checked={cur.initiation[k]}
              onChange={(e) => setDraft({ ...cur, initiation: { ...cur.initiation, [k]: e.target.checked } })} />
            {k}
          </label>
        ))}
        <label className="block text-sm">{ar ? 'أدوار الاعتماد (بفواصل)' : 'Approver roles (comma)'}
          <input className="input block" disabled={!can} data-testid="ask-settings-initiation-approvers"
            value={cur.initiation.approver_roles.join(',')}
            onChange={(e) => setDraft({ ...cur, initiation: { ...cur.initiation,
              approver_roles: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) } })} />
        </label>
        <label className="block text-sm">{ar ? 'أدوار المراجعة (بفواصل)' : 'Reviewer roles (comma)'}
          <input className="input block" disabled={!can} data-testid="ask-settings-initiation-reviewers"
            value={cur.initiation.reviewer_roles.join(',')}
            onChange={(e) => setDraft({ ...cur, initiation: { ...cur.initiation,
              reviewer_roles: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) } })} />
        </label>
        <label className="block text-sm">{ar ? 'الحد الأقصى للمقترحات' : 'Max proposals'}
          <input type="number" className="input block" disabled={!can} data-testid="ask-settings-initiation-max"
            value={cur.initiation.max_proposals}
            onChange={(e) => setDraft({ ...cur, initiation: { ...cur.initiation,
              max_proposals: Math.min(500, Math.max(1, Number(e.target.value) || 50)) } })} />
        </label>
      </fieldset>
      <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="ask-settings-experience">
        <legend className="px-1 text-sm font-semibold">{t('ask.experience_title')}</legend>
        <p className="text-xs text-mute">{t('ask.experience_note')}</p>
        {(['header', 'command_palette', 'contextual', 'connect', 'reports', 'records', 'tables', 'centres', 'mobile_entry', 'quick_actions', 'feedback'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid={`ask-settings-exp-${k}`} checked={cur.experience[k]}
              onChange={(e) => setDraft({ ...cur, experience: { ...cur.experience, [k]: e.target.checked } })} />
            {t(`ask.exp_${k}`)}
          </label>
        ))}
        <div className="space-y-2 rounded border border-line p-3" data-testid="ask-settings-visibility">
          <p className="text-sm font-medium">{t('aiset.ask_visibility_title')}</p>
          <p className="text-xs text-mute">{t('aiset.ask_visibility_note')}</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={!can} data-testid="ask-settings-vis-show" checked={cur.experience.visibility.show}
              onChange={(e) => setDraft({ ...cur, experience: { ...cur.experience, visibility: { ...cur.experience.visibility, show: e.target.checked } } })} />
            {t('aiset.ask_vis_show')}
          </label>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="space-y-1 text-sm"><span>{t('aiset.ask_vis_position')}</span>
              <Select className="input" disabled={!can} data-testid="ask-settings-vis-position" value={cur.experience.visibility.position}
                onChange={(e) => setDraft({ ...cur, experience: { ...cur.experience, visibility: { ...cur.experience.visibility, position: e.target.value as AskVisibility['position'] } } })}>
                <option value="header_start">{t('aiset.ask_vis_position_start')}</option>
                <option value="header_end">{t('aiset.ask_vis_position_end')}</option>
              </Select>
            </label>
            <label className="space-y-1 text-sm"><span>{t('aiset.ask_vis_size')}</span>
              <Select className="input" disabled={!can} data-testid="ask-settings-vis-size" value={cur.experience.visibility.size}
                onChange={(e) => setDraft({ ...cur, experience: { ...cur.experience, visibility: { ...cur.experience.visibility, size: e.target.value as AskVisibility['size'] } } })}>
                <option value="sm">{t('aiset.ask_vis_size_sm')}</option>
                <option value="md">{t('aiset.ask_vis_size_md')}</option>
                <option value="lg">{t('aiset.ask_vis_size_lg')}</option>
              </Select>
            </label>
            <label className="space-y-1 text-sm"><span>{t('aiset.ask_vis_shortcut')}</span>
              <Select className="input" disabled={!can} data-testid="ask-settings-vis-shortcut" dir="ltr" value={cur.experience.visibility.shortcut}
                onChange={(e) => setDraft({ ...cur, experience: { ...cur.experience, visibility: { ...cur.experience.visibility, shortcut: e.target.value as AskVisibility['shortcut'] } } })}>
                <option value="ctrl+shift+k">Ctrl+Shift+K</option>
                <option value="ctrl+.">Ctrl+.</option>
                <option value="ctrl+/">Ctrl+/</option>
                <option value="alt+a">Alt+A</option>
                <option value="none">{t('aiset.ask_vis_shortcut_none')}</option>
              </Select>
            </label>
          </div>
          <div className="space-y-1 text-sm">
            <span>{t('aiset.ask_vis_excluded')}</span>
            <div className="flex flex-wrap gap-4">
              {(['tables', 'forms', 'maps', 'connect', 'field', 'reports', 'settings', 'records', 'centres'] as AskSurface[]).map((surface) => (
                <label key={surface} className="flex items-center gap-2">
                  <input type="checkbox" disabled={!can} data-testid={`ask-settings-vis-exclude-${surface}`}
                    checked={cur.experience.visibility.excluded_surfaces.includes(surface)}
                    onChange={(e) => setDraft({ ...cur, experience: { ...cur.experience, visibility: { ...cur.experience.visibility, excluded_surfaces: e.target.checked
                      ? [...cur.experience.visibility.excluded_surfaces, surface]
                      : cur.experience.visibility.excluded_surfaces.filter((x) => x !== surface) } } })} />
                  {t(`aiset.ask_surface_${surface}`, { defaultValue: t(`ask.surface_${surface}`, { defaultValue: surface }) })}
                </label>
              ))}
            </div>
          </div>
        </div>
      </fieldset>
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
          <button type="button" className="btn btn-accent" data-testid="ask-settings-save" disabled={draft === null || !changed} onClick={() => setOpen(true)}>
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
