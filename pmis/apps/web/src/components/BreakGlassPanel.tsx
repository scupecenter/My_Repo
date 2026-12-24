import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { useBreakGlass, useBreakGlassActivate, useBreakGlassRevoke } from '@/api/supportCenter';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

const RIGHTS = [['templates.edit', 'templates'], ['fields.edit', 'fields'], ['documents.edit', 'documents'], ['warehouse.items.edit', 'warehouse']] as const;

/**
 * Break-glass (999684) over the existing support-access delegation: off by
 * default, the customer System Admin activates with step-up + reason, TTL is
 * capped, revoke is instant (session + delegation), everything is audited.
 * Rendered inside SupportAccess and the Support Center; no second grant engine.
 */
export function BreakGlassPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useBreakGlass();
  const activate = useBreakGlassActivate(), revoke = useBreakGlassRevoke();
  const [search, setSearch] = useState('');
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [rights, setRights] = useState<string[]>([]);
  const [ttl, setTtl] = useState(1);
  const [pending, setPending] = useState<'activate' | { revoke: string } | null>(null);
  const picker = usePicker(who ? '' : search);
  if (!q.data) return null;
  const cfg = q.data.settings;
  const err = (m: { isError: boolean; error: unknown }) => (m.isError ? errText(m.error as never, t) : null);

  return (
    <div className="space-y-2 border-t border-line pt-4 text-sm" data-testid="break-glass-panel">
      <h3 className="font-semibold">{t('breakglass.title')}</h3>
      <p className="text-mute">{cfg.enabled ? t('breakglass.note_on', { max: cfg.max_ttl_hours }) : t('breakglass.note_off')}</p>
      <div className="space-y-2">
        <label className="block">{t('supportaccess.who')}</label>
        {who
          ? <span className="chip" data-testid="breakglass-who">{who.name} <button type="button" className="ms-1" aria-label={t('common.cancel')} onClick={() => { setWho(null); setSearch(''); }}>×</button></span>
          : <>
              <input className="input w-64" data-testid="breakglass-search" placeholder={t('supportaccess.who_ph')}
                value={search} onChange={(e) => setSearch(e.target.value)} disabled={!cfg.enabled} />
              <ul className="mt-1 max-w-sm">{(picker.data ?? []).map((u) => (
                <li key={u.id}><button type="button" className="btn" data-testid={`breakglass-pick-${u.id}`}
                  onClick={() => setWho({ id: u.id, name: u.display_name })}>{u.display_name}</button></li>
              ))}</ul>
            </>}
        <fieldset>
          <legend>{t('supportaccess.rights')}</legend>
          {RIGHTS.filter(([r]) => cfg.allowed_rights.includes(r)).map(([r, k]) => (
            <label key={r} className="me-3 inline-flex items-center gap-1">
              <input type="checkbox" data-testid={`breakglass-right-${k}`} disabled={!cfg.enabled}
                checked={rights.includes(r)}
                onChange={(e) => setRights(e.target.checked ? [...rights, r] : rights.filter((x) => x !== r))} />
              {t(`supportaccess.right_${k}`)}
            </label>
          ))}
        </fieldset>
        <label>{t('breakglass.ttl')}
          <input type="number" min={1} max={cfg.max_ttl_hours} className="input ms-2 w-24" data-testid="breakglass-ttl"
            disabled={!cfg.enabled} value={ttl} onChange={(e) => setTtl(Number(e.target.value))} />
        </label>
        <button className="btn btn-accent ms-2" data-testid="breakglass-activate"
          disabled={!cfg.enabled || !who || rights.length === 0 || ttl < 1 || ttl > cfg.max_ttl_hours}
          onClick={() => setPending('activate')}>
          {t('breakglass.activate')}
        </button>
      </div>
      <ul className="space-y-1" data-testid="breakglass-sessions">
        {q.data.sessions.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-2">
            <span className="chip">{t(`breakglass.state_${s.status}`)}</span>
            <span className="text-mute">{s.reason}</span>
            <span className="text-mute">{new Date(s.expires_at).toLocaleString()}</span>
            {s.status === 'active' && (
              <button className="btn" data-testid={`breakglass-revoke-${s.id}`} onClick={() => setPending({ revoke: s.id })}>
                {t('breakglass.revoke')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {pending === 'activate' && who && (
        <FormDialog open onClose={() => setPending(null)} testid="breakglass-dialog" title={t('breakglass.activate')}
          busy={activate.isPending} error={err(activate)}
          onSubmit={(reason) => activate.mutate({ reason, to_user_id: who.id, rights, ttl_hours: ttl },
            { onSuccess: () => { toast(t('settings.audited')); setPending(null); setWho(null); setRights([]); } })}>
          <p className="text-sm text-mute">{t('breakglass.confirm', { who: who.name, ttl })}</p>
        </FormDialog>
      )}
      {pending !== null && pending !== 'activate' && (
        <FormDialog open onClose={() => setPending(null)} testid="breakglass-dialog" title={t('breakglass.revoke')}
          busy={revoke.isPending} error={err(revoke)}
          onSubmit={(reason) => revoke.mutate({ id: pending.revoke, reason },
            { onSuccess: () => { toast(t('settings.audited')); setPending(null); } })}>
          <p className="text-sm text-mute">{t('breakglass.confirm_revoke')}</p>
        </FormDialog>
      )}
    </div>
  );
}
