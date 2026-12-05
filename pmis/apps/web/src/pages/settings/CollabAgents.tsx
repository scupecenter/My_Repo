import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAgents, useCreateProposal, useDecideProposal, useSaveAgent, type Agent } from '@/api/collab';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useErr } from './wf/useErr';

const blank = { name: '', description: '', trigger_kind: 'manual' as Agent['trigger_kind'], schedule: '', instructions: '' };

/**
 * Settings > Collaboration > Agents (FT-35, migration 8060). Autonomous agents are proposal-only: an agent can only file a proposal, a System Admin approves or
 * rejects it, and approving records the decision and runs nothing. The master switch (Features) is OFF by default; while it is off no agent can be enabled.
 */
export function CollabAgents() {
  const { t } = useTranslation();
  const toast = useToast();
  const err = useErr();
  const q = useAgents();
  const save = useSaveAgent();
  const decide = useDecideProposal();
  const [form, setForm] = useState(blank);
  const [why, setWhy] = useState('');
  const [pick, setPick] = useState('');
  if (!q.data) return <section className="card p-4" data-testid="collab-agents"><QueryFallback queries={[q]} testid="collab-agents-loading" /></section>;
  const { enabled, items, proposals } = q.data;
  const ok = why.trim().length >= 3;
  const name = (id: string) => items.find((a) => a.id === id)?.name ?? '';
  const create = () => save.mutate({ body: { ...form, schedule: form.trigger_kind === 'schedule' && form.schedule ? form.schedule : undefined, enabled: false, reason: why.trim() } },
    { onSuccess: () => { setForm(blank); toast(t('collab.saved')); }, onError: (e) => toast(err(e)) });
  const flip = (a: Agent) => save.mutate({ id: a.id, version: a.version, body: { name: a.name, description: a.description, trigger_kind: a.trigger_kind, schedule: a.schedule ?? undefined, instructions: a.instructions, enabled: !a.enabled, reason: why.trim() } },
    { onSuccess: () => toast(t('collab.saved')), onError: (e) => toast(err(e)) });
  const act = (id: string, decision: 'approved' | 'rejected') => decide.mutate({ id, decision, reason: why.trim() }, { onSuccess: () => toast(t('collab.saved')), onError: (e) => toast(err(e)) });
  return (
    <section className="space-y-4" data-testid="collab-agents">
      <UnsavedGuard scope="settings" dirty={!!(form.name || form.description || form.instructions)} label={t('collab.agent_new')} />
      <header className="card space-y-1 p-4">
        <h2 className="font-bold">{t('collab.agents_title')}</h2>
        <p className="text-sm text-mute">{t('collab.agents_note')}</p>
        {!enabled && <p className="text-sm text-danger" role="status" data-testid="collab-agents-off">{t('collab.agents_master_off')}</p>}
        <label className="block text-sm">{t('collab.reason')}
          <input className="input mt-1 block w-72" data-testid="collab-agent-reason" value={why} onChange={(e) => setWhy(e.target.value)} />
        </label>
      </header>
      <div className="card space-y-2 p-4">
        {items.length === 0 && <p className="text-sm text-mute" data-testid="collab-agents-empty">{t('collab.agents_empty')}</p>}
        <ul className="divide-y divide-line">
          {items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-3 py-2" data-testid={`collab-agent-${a.name}`}>
              <span className="me-auto"><span className="font-semibold">{a.name}</span><span className="block text-xs text-mute">{t(`collab.trigger_${a.trigger_kind}`)}{a.schedule ? ` · ${a.schedule}` : ''} · {a.description}</span></span>
              <span className="text-xs" data-testid={`collab-agent-state-${a.name}`}>{a.enabled ? t('collab.on') : t('collab.off')}</span>
              <button className="btn" data-testid={`collab-agent-flip-${a.name}`} disabled={!ok || save.isPending || (!a.enabled && !enabled)} onClick={() => flip(a)}>{a.enabled ? t('collab.switch_off') : t('collab.switch_on')}</button>
            </li>
          ))}
        </ul>
      </div>
      <div className="card space-y-2 p-4" data-testid="collab-agent-form">
        <h3 className="font-semibold">{t('collab.agent_new')}</h3>
        <input className="input w-full" aria-label={t('collab.agent_name')} placeholder={t('collab.agent_name')} data-testid="collab-agent-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className="input w-full" aria-label={t('collab.agent_description')} placeholder={t('collab.agent_description')} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        <select className="input" aria-label={t('collab.agent_trigger')} value={form.trigger_kind} onChange={(e) => setForm({ ...form, trigger_kind: e.target.value as Agent['trigger_kind'] })}>
          {(['manual', 'schedule', 'event'] as const).map((k) => <option key={k} value={k}>{t(`collab.trigger_${k}`)}</option>)}
        </select>
        {form.trigger_kind === 'schedule' && <input className="input w-full" aria-label={t('collab.agent_schedule')} placeholder={t('collab.agent_schedule')} value={form.schedule} onChange={(e) => setForm({ ...form, schedule: e.target.value })} />}
        <textarea className="input w-full" rows={3} aria-label={t('collab.agent_instructions')} placeholder={t('collab.agent_instructions')} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} />
        <button className="btn btn-accent" data-testid="collab-agent-create" disabled={!ok || !form.name.trim() || save.isPending} onClick={create}>{t('collab.agent_create')}</button>
      </div>
      <div className="card space-y-2 p-4" data-testid="collab-proposals">
        <h3 className="font-semibold">{t('collab.proposals')}</h3>
        <p className="text-xs text-mute">{t('collab.proposals_note')}</p>
        {items.length > 0 && <ProposeForm agents={items} pick={pick} setPick={setPick} />}
        {proposals.length === 0 && <p className="text-sm text-mute" data-testid="collab-proposals-empty">{t('collab.proposals_empty')}</p>}
        <ul className="divide-y divide-line">
          {proposals.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 py-2" data-testid={`collab-proposal-${p.id}`}>
              <span className="me-auto"><span className="font-semibold">{p.title}</span><span className="block text-xs text-mute">{name(p.agent_id)} · {p.rationale}</span></span>
              <span className="text-xs" data-testid={`collab-proposal-status-${p.id}`}>{t(`collab.p_${p.status}`)}</span>
              {p.status === 'pending' && (
                <>
                  <button className="btn" data-testid={`collab-approve-${p.id}`} disabled={!ok || decide.isPending} onClick={() => act(p.id, 'approved')}>{t('collab.approve')}</button>
                  <button className="btn" data-testid={`collab-reject-${p.id}`} disabled={!ok || decide.isPending} onClick={() => act(p.id, 'rejected')}>{t('collab.reject')}</button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** An admin files a proposal on behalf of a listed agent (the only thing an agent can do); it waits for a decision like any other. */
function ProposeForm({ agents, pick, setPick }: { agents: Agent[]; pick: string; setPick: (v: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const err = useErr();
  const id = pick || agents[0].id;
  const create = useCreateProposal(id);
  const [title, setTitle] = useState('');
  const [rationale, setRationale] = useState('');
  return (
    <div className="flex flex-wrap items-end gap-2" data-testid="collab-propose">
      <select className="input" aria-label={t('collab.agent_name')} value={id} onChange={(e) => setPick(e.target.value)}>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
      <input className="input" aria-label={t('collab.proposal_title')} placeholder={t('collab.proposal_title')} data-testid="collab-proposal-title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <input className="input" aria-label={t('collab.proposal_rationale')} placeholder={t('collab.proposal_rationale')} value={rationale} onChange={(e) => setRationale(e.target.value)} />
      <button className="btn" data-testid="collab-propose-send" disabled={!title.trim() || create.isPending}
        onClick={() => create.mutate({ title: title.trim(), action: {}, rationale }, { onSuccess: () => { setTitle(''); setRationale(''); toast(t('collab.saved')); }, onError: (e) => toast(err(e)) })}>{t('collab.propose')}</button>
    </div>
  );
}
