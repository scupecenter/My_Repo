// MSW handlers for contract 0.4.0: departments, the direct manager, messages and announcements (ADR 0013). Synthetic data only.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { AnnouncementAudience, MessageThread } from '@/api/types';
import { accountKeyOf, db, save, stepUpValid, viewer } from './db';
import { detail, uref, userBy } from './handlers.admin';
import { guard, page, problem, stepUp } from './handlers';
import type { MockAnnRow, MockMsg, MockThreadRow } from './orgData';
import { O } from './orgState';
import { uid } from './ids';

const B = API_BASE;
const A = () => db().admin;
const now = () => new Date().toISOString();
const bad = (path: string, code: string, title = 'Validation failed') => problem(422, 'validation_failed', title, { errors: [{ path, code }] });
const isAdmin = () => viewer()?.key === 'pm';
const needAdmin = () => guard() ?? (isAdmin() ? null : problem(403, 'action_forbidden', 'Administrators only'));

/** The signed-in user's id (the same one `/me` and the session report). */
function meId(): string {
  const v = viewer();
  if (!v) return '';
  const u = A().users.find((x) => accountKeyOf(x) === v.key);
  return u ? uref(u).id : uid(v.employee_id ?? '9999');
}
/** UserRef of an id; works for registry people and for local accounts. */
function refOf(id: string) {
  const u = A().users.find((x) => uref(x).id === id);
  return u ? uref(u) : { id, display_name: '?', employee_id: null };
}
const isActive = (id: string) => A().users.some((x) => uref(x).id === id && x.status === 'active');
const activeIds = () => A().users.filter((x) => x.status === 'active').map((x) => uref(x).id);

// ------------------------------------------------------------------ messages
const memberIdsOf = (t: MockThreadRow) => t.members ?? [t.a, t.b];
const msgBody = (x: MockMsg, t: MockThreadRow) => ({
  id: x.id, author: refOf(x.author), body: x.deleted_at ? '' : x.body, created_at: x.created_at,
  edited_at: x.edited_at ?? null, deleted: !!x.deleted_at, forwarded_from: x.forwarded_from ?? null,
  attachments: x.atts ?? [], links: x.links ?? [],
  read_by: memberIdsOf(t).filter((u) => u !== x.author && t.read[u] && t.read[u]! >= x.created_at).map((u) => ({ user: refOf(u), read_at: t.read[u]! })),
});
/** M2 (0.15.2110): channels are OFF until a System Admin turns them on; tests enable them with server.use. */
const channelsFeaturesDefault = { enabled: false, max_members: 50, member_add: 'creator_admin' as const, allow_rename: true, allow_archive: true };
const channelsFeaturesState = () => ({ ...channelsFeaturesDefault, ...(O().channelsFeatures ?? {}), version: O().channelsFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().channelsFeaturesUpdated?.at ?? null, updated_by: O().channelsFeaturesUpdated ? refOf(O().channelsFeaturesUpdated.by) : null });
/** M1 default: the module is OFF until a System Admin turns it on; tests enable it with server.use. */
const msgFeaturesDefault = { enabled: false, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true, max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10, allowed_attachment_types: ['pdf', 'png', 'jpg', 'jpeg', 'xlsx', 'docx', 'txt'], allow_record_links: true, max_record_links: 5, show_read_state: true, recipient_id_display: 'employee_id' as const };
const msgFeaturesState = () => ({ ...msgFeaturesDefault, ...(O().msgFeatures ?? {}), version: O().msgFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().msgFeaturesUpdated?.at ?? null, updated_by: O().msgFeaturesUpdated?.by ? refOf(O().msgFeaturesUpdated.by) : null });
const lastOf = (t: MockThreadRow) => [t.original, ...t.replies].reduce((a, b) => (b.created_at >= a.created_at ? b : a));
function threadBody(t: MockThreadRow, me: string): MessageThread {
  // Original first, replies newest first.
  return { id: t.id, kind: t.kind ?? 'direct', archived: !!t.archived, muted: (t.mutedBy ?? []).includes(me), subject: t.subject, participants: memberIdsOf(t).map(refOf), original: msgBody(t.original, t), replies: [...t.replies].reverse().map((x) => msgBody(x, t)), last_read_at: t.read[me] ?? null };
}
const unreadIn = (t: MockThreadRow, me: string) => [t.original, ...t.replies].some((x) => x.author !== me && (!t.read[me] || x.created_at > t.read[me]!));
function summary(t: MockThreadRow, me: string) {
  const last = lastOf(t), other = t.kind === 'channel' ? t.started_by : t.a === me ? t.b : t.a;
  return { id: t.id, kind: t.kind ?? 'direct', archived: !!t.archived, member_count: memberIdsOf(t).length, subject: t.subject, other: refOf(other), started_by_me: t.started_by === me, last_message_at: last.created_at, last_message_preview: last.deleted_at ? '' : last.body.replace(/\s+/g, ' ').slice(0, 140), last_author: refOf(last.author), reply_count: t.replies.length, unread: unreadIn(t, me), last_deleted: !!last.deleted_at };
}
const mine = (me: string) => O().threads.filter((t) => t.a === me || t.b === me || (t.members ?? []).includes(me));
const thread = (id: string, me: string) => mine(me).find((t) => t.id === id);
const lenOk = (s: unknown, max: number): s is string => typeof s === 'string' && s.trim().length >= 1 && s.length <= max;
const canStart = (me: string, to: string) => isAdmin() || O().managers[me] === to || O().managers[to] === me || msgFeaturesState().enabled === true;
const findMsg = (me: string, id: string) => { for (const t of mine(me)) { if (t.original.id === id) return { t, x: t.original }; const r = t.replies.find((y) => y.id === id); if (r) return { t, x: r }; } return null; };
const takeExtras = (b: { attachment_ids?: string[]; links?: MockMsg['links'] }) => {
  const atts = O().pendingAtts.filter((a) => (b.attachment_ids ?? []).includes(a.id));
  O().pendingAtts = O().pendingAtts.filter((a) => !(b.attachment_ids ?? []).includes(a.id));
  return { atts, links: b.links ?? [] };
};

// ------------------------------------------------------------------ announcements
function resolve(a: AnnouncementAudience, sender: string): string[] {
  const out = new Set<string>();
  if (a.all) activeIds().forEach((i) => out.add(i));
  (a.user_ids ?? []).forEach((i) => out.add(i));
  (a.group_ids ?? []).forEach((g) => A().groups.find((x) => x.id === g)?.members.forEach((e) => out.add(uid(e))));
  (a.role_ids ?? []).forEach((r) => A().assignments.filter((x) => x.is_active_now && x.role.id === r).forEach((x) => out.add(x.user.id)));
  (a.department_ids ?? []).forEach((d) => Object.entries(O().deptOf).forEach(([u, dd]) => { if (dd === d) out.add(u); }));
  out.delete(sender);
  return [...out].filter(isActive);
}
const counts = (r: MockAnnRow) => {
  const agree = r.recipients.filter((i) => r.answers[i]?.decision === 'agree').length, dis = r.recipients.filter((i) => r.answers[i]?.decision === 'disagree').length;
  // GAP-5: stand-in for the sessions-derived read count (everyone but the last recipient was "active after the send").
  const read = r.recipients.length - (r.recipients.length > 1 ? 1 : 0);
  return { recipient_count: r.recipients.length, agree_count: agree, disagree_count: dis, pending_count: r.recipients.length - agree - dis, read_count: read };
};
const annSummary = (r: MockAnnRow) => ({ id: r.id, title: r.title, created_at: r.created_at, created_by: refOf(r.created_by), ...counts(r) });
const deptRef = (id: string | null | undefined) => {
  const d = O().departments.find((x) => x.id === id);
  return d ? { id: d.id, code: d.code, name_en: d.name_en, name_ar: d.name_ar } : null;
};
function annDetail(r: MockAnnRow) {
  const a = r.audience;
  return {
    ...annSummary(r), body: r.body,
    audience: {
      all: !!a.all, users: (a.user_ids ?? []).map(refOf),
      groups: (a.group_ids ?? []).flatMap((g) => A().groups.filter((x) => x.id === g).map((x) => ({ id: x.id, name: x.name, is_system_admins: x.is_system_admins }))),
      roles: (a.role_ids ?? []).flatMap((r2) => A().roles.filter((x) => x.id === r2).map((x) => ({ id: x.id, code: x.code, name_en: x.name_en, name_ar: x.name_ar }))),
      departments: (a.department_ids ?? []).flatMap((d) => { const x = deptRef(d); return x ? [x] : []; }),
    },
  };
}
const rowsOf = (r: MockAnnRow) => r.recipients.map((id) => {
  const ans = r.answers[id];
  return { user: refOf(id), department: deptRef(O().deptOf[id]), decision: ans?.decision ?? ('pending' as const), note: ans?.note ?? null, responded_at: ans?.at ?? null };
}).sort((x, y) => x.user.display_name.localeCompare(y.user.display_name));
const canRead = (r: MockAnnRow) => isAdmin() || r.created_by === meId();
const csv = (v: string | null) => `"${(v ?? '').replace(/"/g, '""')}"`;

export const orgHandlers = [
  // ---- departments
  http.get(`${B}/departments`, ({ request }) => {
    if (!viewer()) return problem(401, 'unauthenticated', 'Sign in required');
    const all = new URL(request.url).searchParams.get('include_inactive') === 'true' && isAdmin();
    const members = (id: string) => Object.values(O().deptOf).filter((d) => d === id).length;
    return HttpResponse.json({ items: O().departments.filter((d) => all || d.is_active).map((d) => ({ ...d, member_count: members(d.id) })).sort((a, b) => a.name_en.localeCompare(b.name_en)) });
  }),
  http.post(`${B}/departments`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { code?: string; name_en?: string; name_ar?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    if (!/^[A-Za-z0-9_]{2,20}$/.test(b.code ?? '')) return bad('/code', 'pattern');
    if (!(b.name_en ?? '').trim()) return bad('/name_en', 'required');
    const code = b.code!.toUpperCase();
    if (O().departments.some((d) => d.code === code)) return problem(409, 'duplicate', 'A department with this code exists');
    const d = { id: crypto.randomUUID(), code, name_en: b.name_en!.trim(), name_ar: b.name_ar?.trim() || null, is_active: true };
    O().departments.push(d); save();
    return HttpResponse.json({ ...d, member_count: 0 }, { status: 201 });
  }),
  http.patch(`${B}/departments/:id`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    const d = O().departments.find((x) => x.id === params.id);
    if (!d) return problem(404, 'not_found', 'Department not found');
    const b = (await request.json()) as { code?: string; name_en?: string; name_ar?: string | null; is_active?: boolean; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    if (!/^[A-Za-z0-9_]{2,20}$/.test(b.code ?? '')) return bad('/code', 'pattern');
    if (!(b.name_en ?? '').trim()) return bad('/name_en', 'required');
    const code = b.code!.toUpperCase();
    if (O().departments.some((x) => x.id !== d.id && x.code === code)) return problem(409, 'duplicate', 'A department with this code exists');
    Object.assign(d, { code, name_en: b.name_en!.trim(), name_ar: b.name_ar?.trim() || null, ...(b.is_active !== undefined ? { is_active: b.is_active } : {}) }); save();
    return HttpResponse.json({ ...d, member_count: Object.values(O().deptOf).filter((x) => x === d.id).length });
  }),

  // ---- direct manager and department of a user
  http.put(`${B}/users/:id/org`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const u = userBy(params.id as string);
    if (!u) return problem(404, 'not_found', 'User not found');
    const b = (await request.json()) as { manager_id?: string | null; department_id?: string | null; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    if (b.manager_id === undefined || b.department_id === undefined) return bad('/manager_id', 'required');
    const me = uref(u).id;
    if (b.manager_id) {
      if (!isActive(b.manager_id)) return bad('/manager_id', 'not_active');
      for (let cur: string | null | undefined = b.manager_id; cur; cur = O().managers[cur]) if (cur === me) return bad('/manager_id', 'manager_loop', 'The manager would report to this person');
    }
    if (b.department_id && !O().departments.some((d) => d.id === b.department_id && d.is_active)) return bad('/department_id', 'not_active');
    O().managers[me] = b.manager_id ?? null; O().deptOf[me] = b.department_id ?? null; u.version += 1; save();
    return HttpResponse.json(detail(u));
  }),

  // ---- messages
  http.get(`${B}/messages/contacts`, () => {
    const g = guard(); if (g) return g;
    const me = meId(), mgr = O().managers[me];
    return HttpResponse.json({
      manager: mgr && isActive(mgr) ? refOf(mgr) : null,
      reports: Object.entries(O().managers).filter(([id, m]) => m === me && isActive(id)).map(([id]) => refOf(id)).sort((a, b) => a.display_name.localeCompare(b.display_name)),
      can_message_anyone: isAdmin(), open: msgFeaturesState().enabled === true,
    });
  }),
  http.get(`${B}/messages/threads`, ({ request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), u = new URL(request.url).searchParams;
    const all = mine(me).sort((a, b) => lastOf(b).created_at.localeCompare(lastOf(a).created_at)).map((t) => summary(t, me));
    const items = all.filter((t) => u.get('unread') !== 'true' || t.unread).slice(0, Number(u.get('limit') ?? 50));
    return HttpResponse.json({ items, page: { limit: Number(u.get('limit') ?? 50), next_cursor: null, total: items.length }, unread_total: all.filter((t) => t.unread).length });
  }),
  http.post(`${B}/messages/threads`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    const b = (await request.json()) as { to_user_id?: string; subject?: string; body?: string; attachment_ids?: string[]; links?: MockMsg['links'] };
    if (!lenOk(b.subject, 200)) return bad('/subject', 'required');
    if (!lenOk(b.body, 5000)) return bad('/body', 'required');
    if (!b.to_user_id || b.to_user_id === me || !isActive(b.to_user_id)) return bad('/to_user_id', 'invalid');
    if (!canStart(me, b.to_user_id)) return problem(403, 'action_forbidden', 'You may write to your manager and your reports only');
    const at = now(), t: MockThreadRow = {
      id: crypto.randomUUID(), subject: b.subject.trim(), a: me, b: b.to_user_id, started_by: me,
      original: { id: crypto.randomUUID(), author: me, body: b.body, created_at: at, ...takeExtras(b) }, replies: [], read: { [me]: at, [b.to_user_id]: null },
    };
    O().threads.push(t); save();
    return HttpResponse.json(threadBody(t, me), { status: 201 });
  }),
  http.get(`${B}/messages/threads/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    return t ? HttpResponse.json(threadBody(t, me)) : problem(404, 'not_found', 'Thread not found');
  }),
  http.post(`${B}/messages/threads/:id/replies`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    if (t.archived) return problem(422, 'archived', 'The channel is archived');
    const b = (await request.json()) as { body?: string; attachment_ids?: string[]; links?: MockMsg['links'] };
    if (!lenOk(b.body, 5000)) return bad('/body', 'required');
    const at = now();
    t.replies.push({ id: crypto.randomUUID(), author: me, body: b.body, created_at: at, ...takeExtras(b) }); t.read[me] = at; save();
    return HttpResponse.json(threadBody(t, me), { status: 201 });
  }),
  http.post(`${B}/messages/threads/:id/read`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    t.read[me] = now(); save();
    return new HttpResponse(null, { status: 204 });
  }),

  // ---- M1 (0.15.2100): features, search, attachments, edit/delete/forward, per-message read
  http.get(`${B}/messages/features`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(msgFeaturesState());
  }),
  http.get(`${B}/settings/messaging-features`, () => {
    const g = needAdmin(); if (g) return g;
    return HttpResponse.json(msgFeaturesState());
  }),
  http.put(`${B}/settings/messaging-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().msgFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().msgFeatures = { ...msgFeaturesDefault, ...(O().msgFeatures ?? {}), ...(b.value ?? {}) };
    O().msgFeaturesVersion = (O().msgFeaturesVersion ?? 1) + 1;
    O().msgFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(msgFeaturesState());
  }),
  http.get(`${B}/messages/search`, ({ request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), q = (new URL(request.url).searchParams.get('q') ?? '').trim().toLowerCase();
    if (q.length < 2) return HttpResponse.json({ items: [] });
    const items = mine(me).flatMap((t) => [t.original, ...t.replies].filter((x) => !x.deleted_at && x.body.toLowerCase().includes(q))
      .map((x) => ({ message_id: x.id, thread_id: t.id, subject: t.subject, snippet: x.body.replace(/\s+/g, ' ').slice(0, 160), created_at: x.created_at, author: refOf(x.author) })))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50);
    return HttpResponse.json({ items });
  }),
  http.post(`${B}/messages/uploads`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const fd = await request.formData(); const f = fd.get('file') as { name?: string; type?: string; size?: number } | null;
    if (!f || typeof f.name !== 'string') return bad('/file', 'required');
    const name = f.name || 'file', ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
    const a = { id: crypto.randomUUID(), original_name: name, ext, mime_type: f.type || 'application/octet-stream', size_bytes: f.size ?? 0 };
    O().pendingAtts.push(a); save();
    return HttpResponse.json(a, { status: 201 });
  }),
  http.get(`${B}/messages/attachments/:id/download`, ({ params }) => {
    const g = guard(); if (g) return g;
    const id = params.id as string;
    const found = O().pendingAtts.find((a) => a.id === id) || mine(meId()).flatMap((t) => [t.original, ...t.replies]).flatMap((x) => x.atts ?? []).find((a) => a.id === id);
    if (!found) return problem(404, 'not_found', 'Attachment not found');
    return new HttpResponse('mock file bytes', { headers: { 'Content-Type': found.mime_type } });
  }),
  http.patch(`${B}/messages/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), hit = findMsg(me, params.id as string);
    if (!hit) return problem(404, 'not_found', 'Message not found');
    const b = (await request.json()) as { body?: string };
    if (hit.x.author !== me || hit.x.deleted_at) return problem(403, 'action_forbidden', 'Not your message');
    if (!lenOk(b.body, 5000)) return bad('/body', 'required');
    hit.x.body = b.body; hit.x.edited_at = now(); save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.delete(`${B}/messages/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), hit = findMsg(me, params.id as string);
    if (!hit) return problem(404, 'not_found', 'Message not found');
    if (hit.x.author !== me) return problem(403, 'action_forbidden', 'Not your message');
    hit.x.deleted_at = now(); save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/messages/:id/forward`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), hit = findMsg(me, params.id as string);
    if (!hit) return problem(404, 'not_found', 'Message not found');
    const b = (await request.json()) as { to_user_id?: string };
    if (!b.to_user_id || b.to_user_id === me || !isActive(b.to_user_id)) return bad('/to_user_id', 'invalid');
    const at = now(), t: MockThreadRow = {
      id: crypto.randomUUID(), subject: `Fwd: ${hit.t.subject}`, a: me, b: b.to_user_id, started_by: me,
      original: { id: crypto.randomUUID(), author: me, body: hit.x.body, created_at: at, forwarded_from: hit.x.id, atts: hit.x.atts, links: hit.x.links },
      replies: [], read: { [me]: at, [b.to_user_id]: null },
    };
    O().threads.push(t); save();
    return HttpResponse.json(threadBody(t, me), { status: 201 });
  }),
  http.post(`${B}/messages/:id/read`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), hit = findMsg(me, params.id as string);
    if (!hit) return problem(404, 'not_found', 'Message not found');
    hit.t.read[me] = now(); save();
    return new HttpResponse(null, { status: 204 });
  }),

  // ---- M2 (0.15.2110): channels
  http.get(`${B}/messages/channels/features`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(channelsFeaturesState());
  }),
  http.get(`${B}/settings/channels-features`, () => {
    const g = guard(); if (g) return g; // any signed-in user reads it; can_edit marks the admin right
    return HttpResponse.json(channelsFeaturesState());
  }),
  http.put(`${B}/settings/channels-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().channelsFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().channelsFeatures = { ...channelsFeaturesDefault, ...(O().channelsFeatures ?? {}), ...(b.value ?? {}) };
    O().channelsFeaturesVersion = (O().channelsFeaturesVersion ?? 1) + 1;
    O().channelsFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(channelsFeaturesState());
  }),
  http.post(`${B}/messages/channels`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    if (!channelsFeaturesState().enabled) return problem(403, 'action_forbidden', 'Channels are off');
    const b = (await request.json()) as { member_ids?: string[]; subject?: string; body?: string };
    if (!lenOk(b.subject, 200)) return bad('/subject', 'required');
    if (!lenOk(b.body, 5000)) return bad('/body', 'required');
    const ids = [...new Set(b.member_ids ?? [])].filter((id) => id !== me);
    if (ids.length < 2) return bad('/member_ids', 'too_few', 'Pick at least two people');
    if (ids.some((id) => !isActive(id))) return bad('/member_ids', 'invalid');
    if (ids.length + 1 > (channelsFeaturesState().max_members ?? 50)) return bad('/member_ids', 'too_many');
    const at = now(), members = [me, ...ids], t: MockThreadRow = {
      id: crypto.randomUUID(), kind: 'channel', members, subject: b.subject.trim(), a: me, b: ids[0]!, started_by: me,
      original: { id: crypto.randomUUID(), author: me, body: b.body, created_at: at, ...takeExtras(b) }, replies: [],
      read: Object.fromEntries(members.map((m) => [m, m === me ? at : null])),
    };
    O().threads.push(t); save();
    return HttpResponse.json(threadBody(t, me), { status: 201 });
  }),
  http.post(`${B}/messages/threads/:id/members`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t || t.kind !== 'channel') return problem(404, 'not_found', 'Channel not found');
    if (!channelsFeaturesState().enabled) return problem(403, 'action_forbidden', 'Channels are off');
    if (t.archived) return problem(422, 'archived', 'The channel is archived');
    const b = (await request.json()) as { user_id?: string };
    if (!b.user_id || !isActive(b.user_id)) return bad('/user_id', 'invalid');
    if (memberIdsOf(t).includes(b.user_id)) return bad('/user_id', 'already_member');
    if (memberIdsOf(t).length + 1 > (channelsFeaturesState().max_members ?? 50)) return bad('/user_id', 'too_many');
    if (channelsFeaturesState().member_add !== 'any_member' && t.started_by !== me && !isAdmin()) return problem(403, 'action_forbidden', 'Only the creator and channels administrators may add members');
    t.members = [...memberIdsOf(t), b.user_id]; t.read[b.user_id] = null; save();
    return HttpResponse.json(threadBody(t, me), { status: 201 });
  }),
  http.delete(`${B}/messages/threads/:id/members/:userId`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t || t.kind !== 'channel') return problem(404, 'not_found', 'Channel not found');
    if (t.started_by !== me && !isAdmin()) return problem(403, 'action_forbidden', 'Only the creator and channels administrators may remove members');
    const uid = params.userId as string;
    if (uid === t.started_by) return problem(422, 'creator_locked', 'The creator cannot be removed');
    if (!memberIdsOf(t).includes(uid)) return problem(404, 'not_found', 'Not a member');
    t.members = memberIdsOf(t).filter((m) => m !== uid); save();
    return HttpResponse.json(threadBody(t, me));
  }),
  http.post(`${B}/messages/threads/:id/leave`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t || t.kind !== 'channel') return problem(422, 'not_a_channel', 'Not a channel');
    t.members = memberIdsOf(t).filter((m) => m !== me); save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.patch(`${B}/messages/threads/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t || t.kind !== 'channel') return problem(404, 'not_found', 'Channel not found');
    if (!channelsFeaturesState().enabled || channelsFeaturesState().allow_rename === false) return problem(403, 'action_forbidden', 'Renaming is off');
    if (t.archived) return problem(422, 'archived', 'The channel is archived');
    if (t.started_by !== me && !isAdmin()) return problem(403, 'action_forbidden', 'Only the creator and channels administrators may rename');
    const b = (await request.json()) as { subject?: string };
    if (!lenOk(b.subject, 200)) return bad('/subject', 'required');
    t.subject = b.subject.trim(); save();
    return HttpResponse.json(threadBody(t, me));
  }),
  http.post(`${B}/messages/threads/:id/archive`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t || t.kind !== 'channel') return problem(404, 'not_found', 'Channel not found');
    if (!channelsFeaturesState().enabled || channelsFeaturesState().allow_archive === false) return problem(403, 'action_forbidden', 'Archiving is off');
    if (t.started_by !== me && !isAdmin()) return problem(403, 'action_forbidden', 'Only the creator and channels administrators may archive');
    const b = (await request.json()) as { archived?: boolean };
    t.archived = b.archived === true; save();
    return HttpResponse.json(threadBody(t, me));
  }),
  http.put(`${B}/messages/threads/:id/prefs`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    const b = (await request.json()) as { muted?: boolean };
    t.mutedBy = b.muted ? [...new Set([...(t.mutedBy ?? []), me])] : (t.mutedBy ?? []).filter((m) => m !== me); save();
    return HttpResponse.json(threadBody(t, me));
  }),

  // ---- announcements
  http.get(`${B}/announcements`, () => {
    const g = needAdmin(); if (g) return g;
    return page(O().announcements.filter(canRead).sort((a, b) => b.created_at.localeCompare(a.created_at)).map(annSummary));
  }),
  http.post(`${B}/announcements`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { title?: string; body?: string; audience?: AnnouncementAudience };
    if (!lenOk(b.title, 200)) return bad('/title', 'required');
    if (!lenOk(b.body, 5000)) return bad('/body', 'required');
    const a: AnnouncementAudience = b.audience ?? { all: false }, me = meId(), recipients = resolve(a, me);
    if (!recipients.length) return bad('/audience', 'no_recipients', 'Nobody matches this audience');
    const row: MockAnnRow = { id: crypto.randomUUID(), title: b.title.trim(), body: b.body, created_at: now(), created_by: me, audience: a, recipients, answers: {} };
    O().announcements.push(row); save();
    return HttpResponse.json(annSummary(row), { status: 201 });
  }),
  http.get(`${B}/announcements/:id/responses/export`, ({ params }) => {
    const g = guard(); if (g) return g;
    const r = O().announcements.find((x) => x.id === params.id);
    if (!r || !canRead(r)) return problem(404, 'not_found', 'Announcement not found');
    const lines = [['employee_id', 'name', 'department', 'decision', 'note', 'responded_at'].join(','), ...rowsOf(r).map((x) => [x.user.employee_id ?? '', x.user.display_name, x.department?.name_en ?? '', x.decision, x.note, x.responded_at ?? ''].map((c) => csv(c)).join(','))];
    return new HttpResponse(`${String.fromCharCode(0xfeff)}${lines.join('\r\n')}\r\n`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="announcement-${r.id.slice(0, 8)}-responses.csv"` } });
  }),
  http.get(`${B}/announcements/:id/responses`, ({ params, request }) => {
    const g = guard(); if (g) return g;
    const r = O().announcements.find((x) => x.id === params.id);
    if (!r || !canRead(r)) return problem(404, 'not_found', 'Announcement not found');
    const u = new URL(request.url).searchParams, dec = u.get('decision'), limit = Number(u.get('limit') ?? 50), from = Number(u.get('cursor') ?? 0);
    const all = rowsOf(r).filter((x) => !dec || x.decision === dec), items = all.slice(from, from + limit);
    return HttpResponse.json({ items, page: { limit, next_cursor: from + limit < all.length ? String(from + limit) : null, total: all.length } });
  }),
  http.post(`${B}/announcements/:id/respond`, async ({ params, request }) => {
    if (!viewer()) return problem(401, 'unauthenticated', 'Sign in required');
    const me = meId(), r = O().announcements.find((x) => x.id === params.id);
    if (!r || !r.recipients.includes(me)) return problem(404, 'not_found', 'Announcement not found');
    const b = (await request.json()) as { decision?: string; note?: string | null };
    if (b.decision !== 'agree' && b.decision !== 'disagree') return bad('/decision', 'invalid');
    if (r.answers[me]) return problem(409, 'duplicate', 'You already answered this announcement');
    if (b.decision === 'disagree' && (b.note ?? '').trim().length < 3) return problem(422, 'note_required', 'A disagreement needs a note', { errors: [{ path: '/note', code: 'required' }] });
    r.answers[me] = { decision: b.decision, note: b.decision === 'disagree' ? b.note!.trim() : null, at: now() }; save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/announcements/:id`, ({ params }) => {
    if (!viewer()) return problem(401, 'unauthenticated', 'Sign in required');
    const r = O().announcements.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'Announcement not found');
    if (canRead(r)) return HttpResponse.json(annDetail(r));
    // A recipient gets the text only.
    if (r.recipients.includes(meId())) return HttpResponse.json({ id: r.id, title: r.title, body: r.body, created_at: r.created_at, created_by: refOf(r.created_by), recipient_count: 0, agree_count: 0, disagree_count: 0, pending_count: 0, audience: {} });
    return problem(404, 'not_found', 'Announcement not found');
  }),
  http.get(`${B}/me/announcements/pending`, () => {
    // Pending and must-change accounts get it too: no guard(), only a session.
    if (!viewer()) return problem(401, 'unauthenticated', 'Sign in required');
    const me = meId();
    return HttpResponse.json({
      items: O().announcements.filter((r) => r.recipients.includes(me) && !r.answers[me]).sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((r) => ({ id: r.id, title: r.title, body: r.body, created_at: r.created_at, created_by: refOf(r.created_by) })),
    });
  }),
];
