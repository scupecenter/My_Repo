import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { Agent, CollabKey, CollabSetting, Channel, ChannelMessage, Proposal } from '@/api/collab';
import { guard, problem } from './handlers';

/** FT-35 and FT-41 (migration 8060): the collaboration switches, proposal-only agents, chat channels and call sessions. Calls and autonomous agents start OFF. */
const B = `${API_BASE}/collaboration`;
const KEYS: CollabKey[] = ['canvas', 'template_gallery', 'chat_channels', 'video_comments', 'calls', 'autonomous_agents'];
let seq = 0;
const id = (p: string) => `${p}-${String(++seq).padStart(4, '0')}`;
let settings: CollabSetting[] = [];
let agents: Agent[] = [];
let proposals: Proposal[] = [];
let channels: Channel[] = [];
let messages: ChannelMessage[] = [];
export const resetCollab = () => {
  seq = 0;
  settings = KEYS.map((key) => ({ key, enabled: key !== 'calls' && key !== 'autonomous_agents', config: {}, updated_at: '2026-12-06T00:00:00Z' }));
  agents = []; proposals = [];
  channels = [{ id: 'ch-general', name: 'general', topic: 'Everyone', visibility: 'public', archived: false, member: true }, { id: 'ch-ops', name: 'ops', topic: 'Operations', visibility: 'public', archived: false, member: false }];
  messages = [];
};
resetCollab();
const on = (k: CollabKey) => settings.find((s) => s.key === k)?.enabled ?? false;
type Body = Record<string, unknown>;

export const collabHandlers = [
  http.get(`${B}/settings`, () => guard() ?? HttpResponse.json({ items: settings })),
  http.put(`${B}/settings/:key`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Body;
    const s = settings.find((x) => x.key === params.key);
    if (!s) return problem(404, 'not_found', 'No such feature');
    s.enabled = b.enabled === true;
    if (!s.enabled && s.key === 'autonomous_agents') agents = agents.map((a) => ({ ...a, enabled: false }));
    return HttpResponse.json(s);
  }),
  http.get(`${B}/agents`, () => guard() ?? HttpResponse.json({ enabled: on('autonomous_agents'), items: agents, proposals })),
  http.post(`${B}/agents`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Body;
    if (b.enabled === true && !on('autonomous_agents')) return problem(409, 'conflict', 'Autonomous agents are switched off');
    const a: Agent = { id: id('ag'), name: String(b.name), description: String(b.description ?? ''), trigger_kind: (b.trigger_kind as Agent['trigger_kind']) ?? 'manual', schedule: (b.schedule as string) ?? null, instructions: String(b.instructions ?? ''), enabled: false, version: 1 };
    agents.push(a);
    return HttpResponse.json(a, { status: 201 });
  }),
  http.put(`${B}/agents/:id`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Body;
    const a = agents.find((x) => x.id === params.id);
    if (!a) return problem(404, 'not_found', 'No such agent');
    if (request.headers.get('If-Match')?.replace(/"/g, '') !== String(a.version)) return problem(412, 'precondition_failed', 'Changed since you read it');
    if (b.enabled === true && !on('autonomous_agents')) return problem(409, 'conflict', 'Autonomous agents are switched off');
    Object.assign(a, { enabled: b.enabled === true, version: a.version + 1 });
    return HttpResponse.json(a);
  }),
  http.post(`${B}/agents/:id/proposals`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Body;
    if (!on('autonomous_agents')) return problem(409, 'conflict', 'Autonomous agents are switched off');
    const p: Proposal = { id: id('pr'), agent_id: String(params.id), title: String(b.title), action: (b.action as Body) ?? {}, rationale: String(b.rationale ?? ''), status: 'pending', decided_by: null, decided_at: null };
    proposals.unshift(p);
    return HttpResponse.json(p, { status: 201 });
  }),
  http.post(`${B}/proposals/:id/decide`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Body;
    const p = proposals.find((x) => x.id === params.id);
    if (!p) return problem(404, 'not_found', 'No such proposal');
    if (p.status !== 'pending') return problem(409, 'conflict', 'Already decided');
    p.status = b.decision === 'approved' ? 'approved' : 'rejected';
    return HttpResponse.json(p);
  }),
  http.get(`${B}/channels`, () => guard() ?? HttpResponse.json({ items: channels })),
  http.post(`${B}/channels`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Body;
    if (channels.some((c) => c.name === b.name)) return problem(409, 'conflict', 'That channel name is taken');
    const c: Channel = { id: id('ch'), name: String(b.name), topic: String(b.topic ?? ''), visibility: b.visibility === 'private' ? 'private' : 'public', archived: false, member: true };
    channels.push(c);
    return HttpResponse.json(c, { status: 201 });
  }),
  http.post(`${B}/channels/:id/join`, ({ params }) => {
    const g = guard(); if (g) return g;
    const c = channels.find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'No such channel');
    if (c.visibility === 'private') return problem(403, 'forbidden', 'Private channel');
    c.member = true;
    return HttpResponse.json({ ok: true });
  }),
  http.get(`${B}/channels/:id/messages`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ items: messages.filter((m) => m.channel_id === params.id) });
  }),
  http.post(`${B}/channels/:id/messages`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Body;
    const m: ChannelMessage = { id: id('m'), channel_id: String(params.id), author_id: 'me', parent_id: (b.parent_id as string) ?? null, body: String(b.body), created_at: '2026-12-06T00:00:00Z' };
    messages.push(m);
    return HttpResponse.json(m, { status: 201 });
  }),
  http.post(`${B}/channels/:id/calls`, async ({ request, params }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as Body;
    if (!on('calls')) return problem(409, 'conflict', 'Calls are switched off');
    return HttpResponse.json({ id: id('call'), channel_id: String(params.id), provider: String(b.provider), join_url: (b.join_url as string) ?? null, status: 'requested' }, { status: 201 });
  }),
  http.post(`${B}/calls/:id/end`, ({ params }) => HttpResponse.json({ id: String(params.id), channel_id: '', provider: '', join_url: null, status: 'ended' })),
];
