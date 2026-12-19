import { KeyRound } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApiTokenSetting, useApiTokens, useCreateApiToken, useRevokeApiToken, useSetApiTokenSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { PlainInput } from '@/components/fieldTypeLibrary';

type Pending = { kind: 'set' } | { kind: 'create' } | { kind: 'revoke'; id: string };

/**
 * Settings, Security, API tokens (migration 0890, contract 0.15.731). A signed-in person makes a read-only token for a script, on chosen scopes, with an end date.
 * The secret is shown once; only its hash is stored. A token runs as its owner, so it never sees more than the owner. Off by default; a System Admin turns it on
 * and sets the limits (the setting part is hidden from everyone else). Making and ending a token ask for a reason and a step-up and are audited.
 */
export function ApiTokens() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const setting = useApiTokenSetting();
  const [all, setAll] = useState(false);
  const list = useApiTokens(all);
  const set = useSetApiTokenSetting(), create = useCreateApiToken(), revoke = useRevokeApiToken();
  const [draft, setDraft] = useState<{ enabled: boolean; max: number; per: number } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>([]);
  const [days, setDays] = useState<number | null>(null);
  const [shown, setShown] = useState<{ name: string; secret: string } | null>(null);
  if (!list.data) return <QueryFallback queries={[list]} testid="tokens-loading" />;
  const cur = setting.data ?? null; // only a System Admin can read the setting
  const v = cur ? (draft ?? { enabled: cur.enabled, max: cur.max_days, per: cur.max_per_user }) : null;
  const dirty = !!cur && !!v && (v.enabled !== cur.enabled || v.max !== cur.max_days || v.per !== cur.max_per_user);
  const validCfg = !!v && v.max >= 1 && v.max <= 365 && v.per >= 1 && v.per <= 50;
  const d = days ?? Math.min(30, list.data.max_days);
  const canCreate = list.data.enabled && name.trim().length > 0 && scopes.length > 0 && d >= 1 && d <= list.data.max_days;
  const close = () => setPending(null);
  const err = (m: { isError: boolean; error: unknown }) => (m.isError ? errText(m.error as never, t) : null);
  const toggle = (x: string, on: boolean) => setScopes(on ? [...scopes, x] : scopes.filter((y) => y !== x));
  const scopeLabel = (s: string) => t(`apitokens.scope_${s.split(':')[0]}`);

  return (
    <section className="card space-y-5 p-4" data-testid="page-api-tokens">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><KeyRound size={16} aria-hidden />{t('apitokens.title')}</h2>
        <p className="text-sm text-mute">{t('apitokens.note')}</p>
      </div>

      {cur && v && (
        <div className="space-y-2" data-testid="tokens-setting">
          <label aria-label={t('apitokens.enable')} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="tokens-enabled" checked={v.enabled} onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />
          <label className="flex items-start gap-2 text-sm">
            <PlainInput type="yes_no" code="tokens-enabled" value={(v.enabled) ? 'true' : ''} onChange={(nv) => setDraft({ ...v, enabled: (nv === 'true') })} extra={{ className: "mt-1", testid: "tokens-enabled" }} />
            <span><span className="font-semibold">{t('apitokens.enable')}</span><span className="block text-xs text-mute">{t('apitokens.enable_note')}</span></span>
          </label>
          <div className="flex flex-wrap gap-3 text-sm">
            <label>{t('apitokens.max_days')}<PlainInput type="number" code="tokens-max" value={String((v.max) ?? '')} onChange={(nv) => setDraft({ ...v, max: Number(nv) })} extra={{ min: 1, max: 365, className: "input ms-2 w-24", testid: "tokens-max" }} /></label>
            <label>{t('apitokens.max_per_user')}<PlainInput type="number" code="tokens-per" value={String((v.per) ?? '')} onChange={(nv) => setDraft({ ...v, per: Number(nv) })} extra={{ min: 1, max: 50, className: "input ms-2 w-24", testid: "tokens-per" }} /></label>
          </div>
          <button className="btn btn-accent" data-testid="tokens-save" disabled={!dirty || !validCfg} onClick={() => setPending({ kind: 'set' })}>{t('apitokens.save')}</button>
        </div>
      )}

      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">{t('apitokens.create')}</h3>
        {!list.data.enabled && <p className="text-sm text-mute" data-testid="tokens-off">{t('apitokens.off')}</p>}
        <div className="flex flex-wrap gap-3 text-sm">
          <label>{t('apitokens.name')}<PlainInput type="text" code="tokens-name" value={name} onChange={(nv) => setName(nv)} disabled={!list.data.enabled} extra={{ className: "input ms-2 w-56", testid: "tokens-name", maxLength: 80 }} /></label>
          <label>{t('apitokens.days')}<PlainInput type="number" code="tokens-days" value={String((d) ?? '')} onChange={(nv) => setDays(Number(nv))} disabled={!list.data.enabled} extra={{ min: 1, max: list.data.max_days, className: "input ms-2 w-24", testid: "tokens-days" }} /></label>
        </div>
        <fieldset className="text-sm">
          <legend>{t('apitokens.scopes')}</legend>
          {list.data.scopes.map((s) => (
            <label key={s} className="me-3 inline-flex items-center gap-1"><PlainInput type="yes_no" code="field" value={(scopes.includes(s)) ? 'true' : ''} onChange={(nv) => toggle(s, (nv === 'true'))} disabled={!list.data.enabled} extra={{ testid: `tokens-scope-${s}` }} />{scopeLabel(s)}</label>
          ))}
        </fieldset>
        <button className="btn btn-accent" data-testid="tokens-create" disabled={!canCreate} onClick={() => setPending({ kind: 'create' })}>{t('apitokens.create_btn')}</button>
      </div>

      {shown && (
        <div className="rounded border border-line p-3 text-sm" role="status" data-testid="tokens-secret-box">
          <p className="font-semibold">{t('apitokens.secret_title', { name: shown.name })}</p>
          <p className="text-mute">{t('apitokens.secret_note')}</p>
          <code className="mt-1 inline-block select-all break-all" dir="ltr" data-testid="tokens-secret">{shown.secret}</code>
          <div><button className="btn mt-2" data-testid="tokens-secret-done" onClick={() => setShown(null)}>{t('apitokens.secret_done')}</button></div>
        </div>
      )}

      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">{all ? t('apitokens.all') : t('apitokens.mine')}</h3>
        {cur && <label className="flex items-center gap-2 text-sm"><PlainInput type="yes_no" code="tokens-all" value={(all) ? 'true' : ''} onChange={(nv) => setAll((nv === 'true'))} extra={{ testid: "tokens-all" }} />{t('apitokens.show_all')}</label>}
        {list.data.items.length === 0 && <p className="text-sm text-mute" data-testid="tokens-none">{t('apitokens.none')}</p>}
        <ul className="space-y-1 text-sm" data-testid="tokens-list">
          {list.data.items.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-2" data-testid={`token-row-${k.id}`}>
              <span className="font-semibold">{k.name}</span>
              <span className="text-mute" dir="ltr">{k.prefix}…</span>
              {all && k.owner && <span className="text-mute">{k.owner.display_name}</span>}
              <span className="text-mute">{k.scopes.map(scopeLabel).join(', ')}</span>
              <span className={`chip ${k.state === 'active' ? '' : 'bg-state-locked-bg text-state-locked-fg'}`} data-testid={`token-state-${k.id}`}>{t(`apitokens.state_${k.state}`)}</span>
              <span className="text-mute">{t('apitokens.until', { when: fmtDateTime(k.expires_at, ar ? 'ar' : 'en') })}</span>
              <span className="text-mute">{k.last_used_at ? t('apitokens.last_used', { when: fmtDateTime(k.last_used_at, ar ? 'ar' : 'en') }) : t('apitokens.never_used')}</span>
              {k.state === 'active' && <button className="btn" data-testid={`token-revoke-${k.id}`} onClick={() => setPending({ kind: 'revoke', id: k.id })}>{t('apitokens.revoke')}</button>}
            </li>
          ))}
        </ul>
      </div>

      {cur && v && (
        <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, enabled: v.enabled, max_days: v.max, max_per_user: v.per, reason }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      )}
      {pending?.kind === 'set' && cur && v && (
        <FormDialog open onClose={close} testid="tokens-dialog" title={t('apitokens.title')} busy={set.isPending} error={err(set)}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled: v.enabled, max_days: v.max, max_per_user: v.per, reason }, { onSuccess: () => { toast(t('settings.audited')); close(); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('apitokens.confirm_set', { enabled: t(v.enabled ? 'apitokens.on' : 'apitokens.off_word'), max: v.max, per: v.per })}</p>
        </FormDialog>
      )}
      {pending?.kind === 'create' && (
        <FormDialog open onClose={close} testid="tokens-dialog" title={t('apitokens.create')} busy={create.isPending} error={err(create)}
          onSubmit={(reason) => create.mutate({ name: name.trim(), scopes, days: d, reason }, { onSuccess: (r) => { toast(t('settings.audited')); setShown({ name: r.token.name, secret: r.secret }); close(); setName(''); setScopes([]); setDays(null); } })}>
          <p className="text-sm text-mute">{t('apitokens.confirm_create', { name: name.trim(), days: d })}</p>
        </FormDialog>
      )}
      {pending?.kind === 'revoke' && (
        <FormDialog open onClose={close} testid="tokens-dialog" title={t('apitokens.revoke')} busy={revoke.isPending} error={err(revoke)}
          onSubmit={(reason) => revoke.mutate({ id: pending.id, reason }, { onSuccess: () => { toast(t('settings.audited')); close(); } })}>
          <p className="text-sm text-mute">{t('apitokens.confirm_revoke')}</p>
        </FormDialog>
      )}
    </section>
  );
}
