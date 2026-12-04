import { Select } from '@/components/Select';
import { HelpCircle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCatalogue, useUsers } from '@/api/admin';
import { useMe } from '@/api/hooks';
import { useAccessExplanation } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/Select';

/** One source row of the answer (the contract types the rows loosely: the database lists them by `source`). */
interface ExplanationSource { source: string; role?: string; role_name?: string; regions?: string[] | '*'; grantor?: { display_name?: string } | null }

/**
 * Settings > Security > Access explanation (N-092, read-only part; migration 0899, contract 0.15.899). Ask why a user holds a
 * (module, action) grant: the database lists every source (System Admin membership, assignments with role, profiles and
 * regions, delegations with grantor and regions). A user asks about themself; a System Admin asks about anyone. It explains,
 * it changes nothing.
 */
export function AccessExplanationSettings() {
  const { t } = useTranslation();
  const me = useMe(true);
  const catalogue = useCatalogue();
  const isAdmin = !!me.data?.is_system_admin;
  const users = useUsers({ q: '', status: 'active', role_id: '' });
  const [uid, setUid] = useState<string | null>(null);
  const [mod, setMod] = useState('');
  const [act, setAct] = useState('view');
  const [asked, setAsked] = useState<{ uid: string; mod: string; act: string } | null>(null);
  const q = useAccessExplanation(asked?.uid ?? null, asked?.mod ?? '', asked?.act ?? '');
  if (!me.data || !catalogue.data || (isAdmin && !users.data)) return <QueryFallback queries={[me, catalogue]} testid="accexplain-loading" />;
  const picked = asked ? q.data : null;
  const ask = () => setAsked({ uid: isAdmin ? uid ?? '' : me.data.user.id, mod, act });
  return (
    <section className="card space-y-4 p-4" data-testid="page-access-explanation">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><HelpCircle size={16} aria-hidden />{t('accex.title')}</h2>
        <p className="text-sm text-mute">{t('accex.note')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {isAdmin && (
          <div><label className="block text-sm font-semibold" htmlFor="accex-user">{t('accex.user')}</label>
            <Select id="accex-user" className="input mt-1 w-full" data-testid="accex-user" value={uid ?? ''} onChange={(e) => setUid(e.target.value || null)}>
              <option value="">{t('accex.pick_user')}</option>
              {(users.data?.items ?? []).map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}
            </Select></div>
        )}
        <div><label className="block text-sm font-semibold" htmlFor="accex-module">{t('accex.module')}</label>
          <Select id="accex-module" className="input mt-1 w-full" data-testid="accex-module" value={mod} onChange={(e) => setMod(e.target.value)}>
            <option value="">{t('accex.pick_module')}</option>
            {catalogue.data.modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}{m.key !== m.name_en ? ` (${m.key})` : ''}</option>)}
          </Select></div>
        <div><label className="block text-sm font-semibold" htmlFor="accex-action">{t('accex.action')}</label>
          <Select id="accex-action" className="input mt-1 w-full" data-testid="accex-action" value={act} onChange={(e) => setAct(e.target.value)}>
            {(catalogue.data.actions ?? []).map((a) => <option key={a} value={a}>{a}</option>)}
          </Select></div>
      </div>
      <button className="btn btn-accent" data-testid="accex-run" disabled={!mod || (isAdmin && !uid)} onClick={ask}>{t('accex.run')}</button>
      {asked && !picked && <QueryFallback queries={[q]} testid="accex-result-loading" />}
      {picked && (
        <div className="space-y-3" data-testid="accex-result">
          <p className={`rounded-lg px-3 py-2 text-sm font-semibold ${picked.allowed ? 'bg-doneBg text-doneInk' : 'bg-lateBg text-lateInk'}`} data-testid="accex-allowed">
            {t(picked.allowed ? 'accex.allowed' : 'accex.denied', { name: picked.user?.display_name ?? '', module: picked.module, action: picked.action })}
          </p>
          {picked.sources.length === 0
            ? <p className="text-sm text-mute" data-testid="accex-none">{t('accex.no_sources')}</p>
            : <ul className="space-y-2">
                {(picked.sources as unknown as ExplanationSource[]).map((s, i) => (
                  <li key={i} className="rounded-lg border border-line p-3 text-sm" data-testid={`accex-source-${i}`}>
                    {s.source === 'system_admin' && <span className="font-semibold">{t('accex.src_admin')}</span>}
                    {s.source === 'assignment' && <span><span className="font-semibold">{t('accex.src_assignment', { role: s.role_name ?? s.role })}</span>{' '}{t('accex.src_regions', { regions: s.regions === '*' ? t('accex.all_regions') : (s.regions ?? []).join(', ') })}</span>}
                    {s.source === 'delegation' && <span><span className="font-semibold">{t('accex.src_delegation', { name: s.grantor?.display_name ?? '' })}</span>{' '}{t('accex.src_regions', { regions: s.regions === '*' ? t('accex.all_regions') : (s.regions ?? []).join(', ') })}</span>}
                  </li>
                ))}
              </ul>}
        </div>
      )}
    </section>
  );
}
