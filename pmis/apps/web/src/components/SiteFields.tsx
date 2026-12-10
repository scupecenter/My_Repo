import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useProposeSiteChange, useSetSiteFieldShowIf, useUpdateSite, type SiteCustomField } from '@/api/qc';
import { useMe } from '@/api/hooks';
import { useRoles } from '@/api/sites';
import { ShowIfEditor } from '@/components/ShowIfEditor';
import { errText, FormDialog } from '@/components/FormDialog';
import { showIfHolds, showIfSummary, type ShowIfRule } from '@/lib/showIf';
import type { SiteDetail } from '@/api/types';
import { taskErrorMessage } from '@/lib/taskErrors';
import { useToast } from './Toast';

type RuleField = SiteCustomField & { id?: string; show_if?: ShowIfRule | null; version?: number };

/**
 * The site's custom fields (owner answer Q130: the yes/no field near_airport). A yes/no field the caller may edit is a switch; the others are shown as
 * values. A change goes through PATCH /sites/{id} with the site's version, and the conditional documents that read the field follow by themselves.
 * Q225 (contract 0.12.10): a field that changes permits or scope (`requires_approval`) is not saved directly: the switch opens a proposal with a reason,
 * which becomes a Change Control draft; the site keeps its approved value until L2 approves it.
 */
export function SiteFields({ site }: { site: SiteDetail }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const save = useUpdateSite(site.id);
  const propose = useProposeSiteChange(site.id);
  const [draft, setDraft] = useState<{ code: string; value: unknown; reason: string } | null>(null);
  const setShowIf = useSetSiteFieldShowIf(site.id);
  const viewerRoles = (useMe(true).data?.assignments ?? []).map((x) => x.role.code);
  const roleList = useRoles().data ?? [];
  const [ruleFor, setRuleFor] = useState<RuleField | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [rule, setRule] = useState<ShowIfRule>({});
  const [ruleErr, setRuleErr] = useState<string | null>(null);
  const allFields = (site.custom_fields ?? []) as RuleField[];
  if (!allFields.length) return null;
  const values = (site.custom ?? {}) as Record<string, unknown>;
  // 4842 (UX-4): a field whose show-if rule does not hold is not shown. Display only: rights, saving and export are unchanged and no value is cleared.
  const fields = allFields.filter((f) => showIfHolds(f.show_if, { data: values, state: 'new', roles: viewerRoles }, f.required));
  const label = (f: SiteCustomField) => (i18n.language === 'ar' && f.label_ar) || f.label_en;
  const show = (v: unknown) => (v === true ? t('common.yes') : v === false ? t('common.no') : v === undefined || v === null || v === '' ? '—' : String(v));
  const send = () => {
    if (!draft) return;
    propose.mutate({ custom: { [draft.code]: draft.value }, reason: draft.reason.trim() }, {
      onSuccess: (r) => { setDraft(null); toast(t('siteFields.proposed', { id: r.items[0]?.change_id ?? '' })); },
      onError: (err) => toast(taskErrorMessage(t as never, err) || t('siteFields.propose_failed'), 'err'),
    });
  };
  return (
    <section className="mt-3 rounded-md border border-line p-3 text-sm" aria-label={t('siteFields.title')} data-testid="site-fields">
      <UnsavedGuard scope="inline" dirty={!!draft} needsReason label={t('siteFields.title')} onSave={(reason) => new Promise<boolean>((res) => { if (!draft) { res(false); return; } propose.mutate({ custom: { [draft.code]: draft.value }, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }); })} />
      <div className="flex flex-wrap items-center gap-4">
        <span className="font-semibold">{t('siteFields.title')}</span>
        {fields.map((f) => {
          const v = values[f.code];
          if (f.type === 'bool' && f.can_edit && f.requires_approval) {
            const pending = draft?.code === f.code;
            return (
              <label key={f.code} className="inline-flex items-center gap-2" data-testid={`site-field-${f.code}`}>
                <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" data-testid={`site-field-input-${f.code}`} checked={pending ? draft!.value === true : v === true}
                  disabled={propose.isPending} onChange={(e) => setDraft(e.target.checked === (v === true) ? null : { code: f.code, value: e.target.checked, reason: '' })} />
                {label(f)}
                <span className="chip bg-card2 text-xs" data-testid={`site-field-approval-${f.code}`} title={t('siteFields.requires_approval_hint')}>{t('siteFields.requires_approval')}</span>
              </label>
            );
          }
          if (f.type === 'bool' && f.can_edit) {
            return (
              <label key={f.code} className="inline-flex items-center gap-2" data-testid={`site-field-${f.code}`}>
                <input type="checkbox" className="h-4 w-4 accent-[var(--accent)]" data-testid={`site-field-input-${f.code}`} checked={v === true} disabled={save.isPending}
                  onChange={(e) => save.mutate({ version: site.version, custom: { [f.code]: e.target.checked } }, {
                    onSuccess: () => toast(t('siteFields.saved')),
                    onError: (err) => toast(taskErrorMessage(t as never, err) || t('siteFields.failed'), 'err'),
                  })} />
                {label(f)}
              </label>
            );
          }
          return <span key={f.code} data-testid={`site-field-${f.code}`}><span className="text-mute">{label(f)}:</span> <b>{show(v)}</b></span>;
        })}
        {site.can_admin_edit && <button type="button" className="btn btn-ghost text-xs" data-testid="site-fields-rules-open" onClick={() => setRulesOpen(!rulesOpen)}>{t('siteFields.showif_rules')}</button>}
      </div>
      {rulesOpen && site.can_admin_edit && (
        <ul className="mt-2 space-y-1" data-testid="site-fields-rules">
          {allFields.map((f) => (
            <li key={f.code} className="flex flex-wrap items-center gap-2" data-testid={`site-field-rule-${f.code}`}>
              <span>{label(f)}</span>
              <span className="text-mute text-xs">{showIfSummary(f.show_if, (c) => { const o = allFields.find((x) => x.code === c); return o ? label(o) : c; })}</span>
              {f.id && !f.required && <button type="button" className="btn btn-ghost text-xs" data-testid={`site-field-rule-edit-${f.code}`} onClick={() => { setRule(f.show_if ?? {}); setRuleErr(null); setRuleFor(f); }}>{t('siteFields.showif_edit')}</button>}
            </li>
          ))}
        </ul>
      )}
      <FormDialog inline open={!!ruleFor} onClose={() => setRuleFor(null)} testid="site-field-showif" title={ruleFor ? t('showIf.title', { code: ruleFor.code }) : ''} error={ruleErr} busy={setShowIf.isPending}
        onSubmit={(reason) => ruleFor?.id && setShowIf.mutate({ fieldId: ruleFor.id, version: ruleFor.version, rule: Object.keys(rule).length ? rule : null, reason }, {
          onSuccess: () => { setRuleFor(null); toast(t('siteFields.showif_saved')); },
          onError: (err) => setRuleErr(errText(err, t)),
        })}>
        {ruleFor && (
          <div className="space-y-2">
            <ShowIfEditor noStates rule={rule} onChange={setRule} columns={allFields} roles={roleList} self={ruleFor.code} />
            <button type="button" className="btn btn-ghost text-sm" data-testid="site-field-showif-clear" onClick={() => setRule({})}>{t('showIf.clear')}</button>
          </div>
        )}
      </FormDialog>
      {draft && (
        <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="site-field-proposal">
          <span className="text-mute">{t('siteFields.propose_note', { field: label(fields.find((f) => f.code === draft.code)!), value: show(draft.value) })}</span>
          <input className="input min-w-[16rem] flex-1" aria-label={t('siteFields.reason')} placeholder={t('siteFields.reason')} data-testid="site-field-proposal-reason"
            value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} />
          <button className="btn btn-primary" data-testid="site-field-proposal-send" disabled={!draft.reason.trim() || propose.isPending} onClick={send}>{t('siteFields.propose')}</button>
          <button className="btn" onClick={() => setDraft(null)}>{t('common.cancel')}</button>
        </div>
      )}
    </section>
  );
}
