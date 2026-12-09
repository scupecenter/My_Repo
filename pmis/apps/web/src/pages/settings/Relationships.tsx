import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { useRelationships, useRelationshipsOps, type RelationshipsData } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';

type SettingKey = keyof RelationshipsData['settings'];
const KEYS: SettingKey[] = ['enforce_gecol_contractor', 'cancel_notify', 'lifecycle_sync',
  'lifecycle_sync_contractor', 'lifecycle_sync_user', 'lifecycle_sync_task', 'reciprocal_proposals'];

/**
 * Settings, Registers, Relationships (admin only; Report2, migration 9111). The relationship
 * switches (GECOL contractor enforcement and the lifecycle propagation switches are OFF by
 * default), the orphan/FK report with the validate door, contractor deactivate/reactivate with
 * notify and optional reassign of open work, and user work reassign (ball + approval votes).
 * Every write needs a reason and is audited in the database.
 */
export function Relationships() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRelationships();
  const ops = useRelationshipsOps();
  const [reason, setReason] = useState('');
  const [party, setParty] = useState('');
  const [successor, setSuccessor] = useState('');
  const [force, setForce] = useState(false);
  const [fromQ, setFromQ] = useState('');
  const [toQ, setToQ] = useState('');
  const [fromUser, setFromUser] = useState('');
  const [toUser, setToUser] = useState('');
  const fromHits = usePicker(fromQ);
  const toHits = usePicker(toQ);
  if (!q.data) return <QueryFallback queries={[q]} testid="rel-loading" />;
  const d = q.data;
  const fail = (e: unknown) => toast(errText(e, t), 'err');
  const ok = () => toast(t('relationships.saved'), 'ok');
  const needReason = reason.trim().length >= 3;
  const busy = ops.save.isPending || ops.validateFks.isPending || ops.contractor.isPending || ops.reassignUser.isPending;
  const chosen = d.contractors.find((c) => c.id === party);
  return (
    <section className="space-y-4" data-testid="relationships">
      <header>
        <h2 className="text-lg font-semibold">{t('relationships.title')}</h2>
        <p className="text-sm text-mute">{t('relationships.intro')}</p>
      </header>
      <label className="flex flex-col gap-0.5 text-sm"><span className="text-xs text-mute">{t('relationships.reason')}</span>
        <input className="input w-96 max-w-full" data-testid="rel-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>

      <ul className="space-y-2" data-testid="rel-settings">
        {KEYS.map((k) => (
          <li key={k} className="flex flex-wrap items-center gap-3 rounded border border-line p-3 text-sm">
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{t(`relationships.${k}`)}</span>
              <span className="block text-xs text-mute">{t(`relationships.${k}_help`)}</span>
            </span>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={d.settings[k]} disabled={busy || !needReason} data-testid={`rel-${k}`}
                onChange={(e) => ops.save.mutate({ values: { [k]: e.target.checked }, reason: reason.trim() }, { onSuccess: ok, onError: fail })} />
              {t('relationships.enabled')}
            </label>
          </li>
        ))}
      </ul>
      {!needReason && <p className="text-xs text-mute">{t('relationships.reason_help')}</p>}

      <div className="rounded border border-line p-3 text-sm" data-testid="rel-orphans">
        <h3 className="font-semibold">{t('relationships.orphans')}</h3>
        <ul className="mt-1 space-y-0.5 text-mute">
          <li>{t('relationships.orphan_hlc', { n: d.orphans.hlc_pr_links_bad_entity })}</li>
          <li>{t('relationships.orphan_weather', { n: d.orphans.site_weather_bad_site })}</li>
          <li>{t('relationships.orphan_gecol', { n: d.orphans.gecol_bad_contractor })}</li>
          <li>{t('relationships.reciprocity', { n: d.reciprocity.two_way, m: d.reciprocity.one_way.length })}</li>
          <li>{t('relationships.fk_state', {
            weather: t(d.fk.site_weather_site_fk ? 'relationships.fk_validated' : 'relationships.fk_not_valid'),
            hlc: t(d.fk.hlc_pr_links_site_fk ? 'relationships.fk_validated' : 'relationships.fk_not_valid'),
          })}</li>
        </ul>
        <button type="button" className="btn mt-2 px-2 py-1 text-xs" disabled={busy || !needReason} data-testid="rel-validate-fks"
          onClick={() => ops.validateFks.mutate(reason.trim(), {
            onSuccess: (r) => toast(t('relationships.fk_done', { n: r.validated.length, m: Object.keys(r.blocked).length }), 'ok'),
            onError: fail,
          })}>{t('relationships.validate_fks')}</button>
      </div>

      <div className="rounded border border-line p-3 text-sm" data-testid="rel-contractor">
        <h3 className="font-semibold">{t('relationships.contractor')}</h3>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('relationships.contractor_pick')}</span>
            <select className="input" data-testid="rel-party" value={party} onChange={(e) => setParty(e.target.value)}>
              <option value="">{t('registers.choose')}</option>
              {d.contractors.map((c) => (
                <option key={c.id} value={c.id}>{c.name} — {t(c.is_active ? 'relationships.active' : 'relationships.inactive')} ({c.open_records})</option>
              ))}
            </select></label>
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('relationships.successor_party')}</span>
            <select className="input" data-testid="rel-successor" value={successor} onChange={(e) => setSuccessor(e.target.value)}>
              <option value="">{t('relationships.none')}</option>
              {d.contractors.filter((c) => c.is_active && c.id !== party).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={force} data-testid="rel-force" onChange={(e) => setForce(e.target.checked)} />
            {t('relationships.force')}
          </label>
          {chosen && (
            <button type="button" className="btn btn-accent px-2 py-1 text-xs" disabled={busy || !needReason} data-testid="rel-party-toggle"
              onClick={() => ops.contractor.mutate(
                { id: chosen.id, active: !chosen.is_active, force, reassign_to: successor || null, reason: reason.trim() },
                { onSuccess: (r) => toast(t('relationships.contractor_done', { n: r.reassigned }), 'ok'), onError: fail })}>
              {t(chosen.is_active ? 'relationships.deactivate' : 'relationships.reactivate')}
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-mute">{t('relationships.contractor_help')}</p>
      </div>

      <div className="rounded border border-line p-3 text-sm" data-testid="rel-user">
        <h3 className="font-semibold">{t('relationships.user_reassign')}</h3>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('relationships.from_user')}</span>
            <input className="input" data-testid="rel-from-q" value={fromQ} onChange={(e) => { setFromQ(e.target.value); setFromUser(''); }} />
            <select className="input" data-testid="rel-from" value={fromUser} onChange={(e) => setFromUser(e.target.value)}>
              <option value="">{t('registers.choose')}</option>
              {(fromHits.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
            </select></label>
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('relationships.to_user')}</span>
            <input className="input" data-testid="rel-to-q" value={toQ} onChange={(e) => { setToQ(e.target.value); setToUser(''); }} />
            <select className="input" data-testid="rel-to" value={toUser} onChange={(e) => setToUser(e.target.value)}>
              <option value="">{t('registers.choose')}</option>
              {(toHits.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
            </select></label>
          <button type="button" className="btn btn-accent px-2 py-1 text-xs" data-testid="rel-user-go"
            disabled={busy || !needReason || !fromUser || !toUser || fromUser === toUser}
            onClick={() => ops.reassignUser.mutate({ id: fromUser, to: toUser, reason: reason.trim() }, {
              onSuccess: (r) => toast(t('relationships.user_done', { tasks: r.tasks, records: r.records, votes: r.approval_votes }), 'ok'),
              onError: fail,
            })}>{t('relationships.reassign')}</button>
        </div>
        <p className="mt-1 text-xs text-mute">{t('relationships.user_help')}</p>
      </div>
    </section>
  );
}
