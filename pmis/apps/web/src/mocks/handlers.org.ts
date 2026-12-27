// MSW handlers for contract 0.4.0: departments, the direct manager, messages and announcements (ADR 0013). Synthetic data only.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { AnnouncementAudience, MessageThread } from '@/api/types';
import { accountKeyOf, db, save, stepUpValid, viewer } from './db';
import { detail, uref, userBy } from './handlers.admin';
import { guard, page, problem, stepUp } from './handlers';
import type { MockAnnRow, MockMeetingRow, MockMsg, MockTaskProposal, MockThreadRow } from './orgData';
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
/** UserRef without the 8072 attachment: the *FeaturesState builders use it so refOf -> presenceOfUser -> featuresState -> refOf cannot cycle. */
function refBare(id: string) {
  const u = A().users.find((x) => uref(x).id === id);
  return u ? uref(u) : { id, display_name: '?', employee_id: null };
}
function refOf(id: string) {
  const base = refBare(id);
  const pr = presenceOfUser(id); // 8072: presence rides the user refs of the messaging payloads while the door is on
  return pr ? { ...base, presence: pr } : base;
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
  pinned: !x.deleted_at && O().messagePins.some((p) => p.message_id === x.id),
  link_previews: linkPreviewsOf(x),
  thread_mark: cthMarkOf(t, x),
  system_kind: x.system_kind ?? null, system_message_id: x.system_message_id ?? null,
});
/** M2 (0.15.2110): channels are OFF until a System Admin turns them on; tests enable them with server.use. */
const channelsFeaturesDefault = { enabled: false, max_members: 50, member_add: 'creator_admin' as 'creator_admin' | 'any_member', allow_rename: true, allow_archive: true };
const channelsFeaturesState = () => ({ ...channelsFeaturesDefault, ...(O().channelsFeatures ?? {}), version: O().channelsFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().channelsFeaturesUpdated?.at ?? null, updated_by: O().channelsFeaturesUpdated ? refOf(O().channelsFeaturesUpdated!.by) : null });
/** M1 default: the module is OFF until a System Admin turns it on; tests enable it with server.use. */
const searchFeaturesDefault = { enabled: false, fuzzy: true, max_results: 25, min_query_length: 2, search_archived_channels: false };
/** 8069 default: pins are OFF until a System Admin turns them on; tests enable them with server.use. */
const pinsFeaturesDefault = { enabled: false, max_pinned_messages_per_thread: 20, max_pinned_threads_per_user: 10, channel_pinners: 'admins' as 'admins' | 'everyone', show_pin_event_in_thread: true };
const pinsFeaturesState = () => ({ ...pinsFeaturesDefault, ...(O().pinsFeatures ?? {}), version: O().pinsFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().pinsFeaturesUpdated?.at ?? null, updated_by: O().pinsFeaturesUpdated?.by ? refOf(O().pinsFeaturesUpdated!.by) : null });
/** 8067 default: reactions are OFF until a System Admin turns them on; tests enable them with server.use. */
const reactionsFeaturesDefault = { enabled: false, allowed_emojis: ['👍', '❤️', '😂', '🎉', '😮', '😢', '🙏'], max_reactors_per_message: 20, notify_author: true };
const reactionsFeaturesState = () => ({ ...reactionsFeaturesDefault, ...(O().reactionsFeatures ?? {}), version: O().reactionsFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().reactionsFeaturesUpdated?.at ?? null, updated_by: O().reactionsFeaturesUpdated?.by ? refOf(O().reactionsFeaturesUpdated!.by) : null });
/** 8082 default: advanced points are OFF (master + sub-switches) until a System Admin turns them on. */
const advancedFeaturesDefault: Record<string, unknown> = { enabled: false, moderation_enabled: false, moderation_categories: ['spam', 'abuse', 'harassment', 'other'], moderation_auto_hide_threshold: 3, moderation_hide_reporter_from_author: true, ediscovery_enabled: false, ediscovery_max_messages: 1000, ediscovery_include_attachments: true, ediscovery_include_edit_history: false, ediscovery_require_reason: true, dlp_enabled: false, dlp_action: 'block', dlp_keywords: [], dlp_blocked_extensions: [], dlp_blocked_hashes: [], dlp_max_attachment_mb: 25, dlp_scan_attachments: true, meeting_artifacts_enabled: false, recording_enabled: false, transcription_enabled: false, meeting_notes_enabled: false, action_items_enabled: false, artifact_retention_days: 365, transcription_languages: ['en', 'ar'], require_participant_consent: true, project_channels_enabled: false, project_channel_auto_create: false, project_channel_name_template: '{site} project', project_channel_welcome: '', contextual_enabled: false, contextual_kinds: ['site', 'register', 'record', 'meeting', 'task', 'report'], meeting_to_action_enabled: false, action_default_due_days: 7, action_require_owner: true, analytics_enabled: false, analytics_min_group_size: 3, analytics_max_days: 90, edit_history_enabled: false, edit_history_show_bodies_to: 'author_admin', edit_history_max_versions: 20, moderation_suspend_days: 7, moderation_appeal_window_days: 30, dlp_pattern_ids: true, dlp_pattern_keys: true, dlp_pattern_phones: true, meeting_summary_enabled: false, project_channel_archive_on_close: true, project_channel_sync_members: true, analytics_unanswered_hours: 24, analytics_inactive_days: 14, edit_history_retention_days: 365, e2e_enabled: false, e2e_allowed_kinds: ['direct', 'channel'], e2e_require_for_external: false, e2e_metadata_only_export: true, e2e_allow_moderation_metadata: true };
const advancedFeaturesState = () => ({ ...advancedFeaturesDefault, ...(O().advancedFeatures ?? {}), version: O().advancedFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().advancedFeaturesUpdated?.at ?? null, updated_by: O().advancedFeaturesUpdated?.by ? refOf(O().advancedFeaturesUpdated!.by) : null });
const isChannelPinner = (t: MockThreadRow, me: string) => t.kind !== 'channel' || pinsFeaturesState().channel_pinners === 'everyone' || isAdmin() || t.started_by === me;
/** 8071 default: channel threads are OFF until a System Admin turns them on; the three auto-follow switches ship on; tests enable the module with server.use. */
const cthFeaturesDefault = { enabled: false, follow_on_reply: true, follow_on_start: true, follow_on_mention: true, show_reply_marks_in_flow: true, max_thread_panel_messages: 200 };
const cthFeaturesState = () => ({ ...cthFeaturesDefault, ...(O().channelThreadsFeatures ?? {}), version: O().channelThreadsFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().channelThreadsFeaturesUpdated?.at ?? null, updated_by: O().channelThreadsFeaturesUpdated?.by ? refOf(O().channelThreadsFeaturesUpdated!.by) : null });
const cthOn = () => cthFeaturesState().enabled === true;
/** 8072 default: presence is OFF until a System Admin turns it on; while off nothing is collected and no payload carries it. */
const presenceFeaturesDefault = { enabled: false, away_after_minutes: 10, offline_grace_seconds: 60, default_visibility: 'organization' as 'everyone' | 'organization' | 'nobody', show_last_seen: false };
const presenceFeaturesState = () => ({ ...presenceFeaturesDefault, ...(O().presenceFeatures ?? {}), version: O().presenceFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().presenceFeaturesUpdated?.at ?? null, updated_by: O().presenceFeaturesUpdated ? refBare(O().presenceFeaturesUpdated!.by) : null });
const presOn = () => presenceFeaturesState().enabled === true;
/** 8074 default: link previews are OFF until a System Admin turns them on; while off nothing is fetched and no payload carries a card. */
const linkPreviewFeaturesDefault = { enabled: false, max_previews_per_message: 3, fetch_timeout_ms: 3000, cache_ttl_hours: 24, allowed_schemes: ['https'], blocked_domains: [] as string[], allowed_domains: [] as string[], show_images: true, previews_in_e2e_threads: false };
const linkPreviewFeaturesState = () => ({ ...linkPreviewFeaturesDefault, ...(O().linkPreviewFeatures ?? {}), version: O().linkPreviewFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().linkPreviewFeaturesUpdated?.at ?? null, updated_by: O().linkPreviewFeaturesUpdated ? refBare(O().linkPreviewFeaturesUpdated!.by) : null });
const lpOn = () => linkPreviewFeaturesState().enabled === true;
/** 8077 default: drafts are OFF until a System Admin turns them on; while off the composer keeps no drafts. */
const draftsFeaturesDefault = { enabled: false, max_draft_chars: 10000, save_debounce_ms: 1500 };
const draftsFeaturesState = () => ({ ...draftsFeaturesDefault, ...(O().draftsFeatures ?? {}), version: O().draftsFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().draftsFeaturesUpdated?.at ?? null, updated_by: O().draftsFeaturesUpdated ? refBare(O().draftsFeaturesUpdated!.by) : null });
const drOn = () => draftsFeaturesState().enabled === true;
/** 8078 default: external channels are OFF until a System Admin turns them on; while off every external door refuses. */
const externalFeaturesDefault = { enabled: false, allowed_inviter_roles: ['channel_admin'], guest_session_days: 30, email_bridge: true, digest_frequency: 'hourly', max_guests_per_channel: 50 };
const externalFeaturesState = () => ({ ...externalFeaturesDefault, ...(O().externalFeatures ?? {}), version: O().externalFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().externalFeaturesUpdated?.at ?? null, updated_by: O().externalFeaturesUpdated ? refBare(O().externalFeaturesUpdated!.by) : null });
const extOn = () => externalFeaturesState().enabled === true;
/** 8080 default: Ask is OFF until a System Admin turns it on; while off no Ask entry shows and no question is processed. */
const askFeaturesDefault = { enabled: false, daily_questions_per_user: 100, conversation_retention_days: 90, allow_share_to_thread: true, modules_in_scope: ['acceptance_tests', 'incidents'] };
const askFeaturesState = () => ({ ...askFeaturesDefault, ...(O().askFeatures ?? {}), version: O().askFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().askFeaturesUpdated?.at ?? null, updated_by: O().askFeaturesUpdated ? refBare(O().askFeaturesUpdated!.by) : null });
const askOn = () => askFeaturesState().enabled === true;
/** 8077: my own draft of the thread, while the door is on; the row's only reader is its author. */
const draftOf = (t: MockThreadRow, me: string) => (drOn() ? O().messageDrafts[t.id]?.[me] ?? null : null);
/** A deterministic stand-in for the door's sha256 url_hash on the cards the mock serves: stable per URL. The hide
 * handler matches the client's real sha256 (async) and stores the URL, so the round-trip works either way. */
const mockUrlHash = (u: string) => { let h1 = 0x811c9dc5, h2 = 0x01000193; for (let i = 0; i < u.length; i++) { h1 = Math.imul(h1 ^ u.charCodeAt(i), 0x01000193); h2 = Math.imul(h2 ^ u.charCodeAt(i), 0x811c9dc5); } return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(4); };
const realUrlHash = async (u: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(u)))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** 8074: the cards of a message, from its body's URLs, capped, the sender-hidden ones filtered (the mock never fetches: every card is ready). */
const linkPreviewsOf = (x: MockMsg) => {
  if (!lpOn() || x.deleted_at) return [];
  const f = linkPreviewFeaturesState();
  const urls = [...new Set((x.body.match(/https?:\/\/[^\s<>"']+/g) ?? []).map((u) => u.replace(/^[.,!?;:]+$/, '').replace(/([^.,!?;:])[.,!?;:]+$/, '$1')))];
  const hidden = O().linkPreviewHides[x.id] ?? [];
  return urls.filter((u) => {
    let host: string; try { host = new URL(u).hostname; } catch { return false; }
    if (!f.allowed_schemes.includes(u.split(':')[0] ?? '')) return false;
    if (f.blocked_domains.includes(host)) return false;
    if (f.allowed_domains.length && !f.allowed_domains.includes(host)) return false;
    return true;
  }).slice(0, f.max_previews_per_message).filter((u) => !hidden.includes(u)).map((u) => {
    let host = u;
    try { host = new URL(u).hostname; } catch { /* an unparseable URL keeps itself as the label */ }
    return { url: u, url_hash: mockUrlHash(u), state: 'ready' as const, title: `Preview of ${host}`, description: 'A fetched description line', image_url: null, site_name: host, fetched_at: x.created_at, source: 'web' as const, internal_kind: null, no_access: false };
  });
};
/** 8072: the snapshot a caller sees of a user, or null (door off, or the user hides with `nobody` - reads as absence, never as hidden). */
const presenceOfUser = (id: string) => {
  if (!presOn() || (O().presenceVisibility[id] ?? presenceFeaturesState().default_visibility) === 'nobody') return null;
  const p = O().presence[id];
  const expired = p?.until && new Date(p.until).getTime() <= Date.now();
  const held = p && !expired && (p.status === 'busy' || p.status === 'dnd');
  const lastActive = p?.last_active ?? null;
  const away = !lastActive || Date.now() - new Date(lastActive).getTime() > Math.max(presenceFeaturesState().away_after_minutes * 60_000, presenceFeaturesState().offline_grace_seconds * 1000);
  return {
    status: held ? p.status : away ? 'away' : 'available',
    message: held ? p.message : null,
    ...(presenceFeaturesState().show_last_seen ? { last_active_at: lastActive } : {}),
  };
};
const followAdd = (me: string, tid: string) => { O().threadFollows[me] = [...new Set([...(O().threadFollows[me] ?? []), tid])]; };
/** The flow mark of a channel message that has a thread (8071), or null. */
const cthMarkOf = (t: MockThreadRow, x: MockMsg) => {
  if (t.kind !== 'channel' || t.parent_channel_id || !cthOn() || cthFeaturesState().show_reply_marks_in_flow !== true) return null;
  const th = O().threads.find((c) => c.parent_channel_id === t.id && c.root_message_id === x.id);
  if (!th) return null;
  const reps = th.replies.filter((r) => !r.system_kind && !r.deleted_at);
  const seen = new Set<string>(), repliers: string[] = [];
  for (const r of [...reps].reverse()) { if (!seen.has(r.author)) { seen.add(r.author); repliers.push(r.author); } if (repliers.length >= 3) break; }
  return { thread_id: th.id, reply_count: reps.length, last_reply_at: reps.length ? reps[reps.length - 1]!.created_at : th.original.created_at, repliers: repliers.map(refOf) };
};
const searchFeaturesState = () => ({ ...searchFeaturesDefault, ...(O().searchFeatures ?? {}), version: O().searchFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().searchFeaturesUpdated?.at ?? null, updated_by: O().searchFeaturesUpdated?.by ? refOf(O().searchFeaturesUpdated!.by) : null });
const msgFeaturesDefault = { enabled: false, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true, max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10, allowed_attachment_types: ['pdf', 'png', 'jpg', 'jpeg', 'xlsx', 'docx', 'txt'], allow_record_links: true, max_record_links: 5, show_read_state: true, recipient_id_display: 'employee_id' as const };
const meetingsFeaturesDefault: Record<string, unknown> = { enabled: false, allow_join_links: true, allow_maybe: true, minutes_edit: 'organizer' };
const meetingsFeaturesState = () => ({ ...meetingsFeaturesDefault, ...(O().meetingsFeatures ?? {}), version: O().meetingsFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().meetingsFeaturesUpdated?.at ?? null, updated_by: O().meetingsFeaturesUpdated ? refOf(O().meetingsFeaturesUpdated!.by) : null }) as { enabled: boolean; allow_join_links: boolean; allow_maybe: boolean; minutes_edit: string; version: number; can_edit: boolean; updated_at: string | null; updated_by: ReturnType<typeof refOf> | null };
const siteCodeOf = (id: string | null) => { if (!id) return null; const st = ((A() as unknown as { sites?: { id: string; site_code?: string; code?: string }[] }).sites)?.find((x) => x.id === id); return st?.site_code ?? st?.code ?? null; };
const meetingSummary = (m: MockMeetingRow, me: string) => {
  const mine = m.participants.find((p) => p.user_id === me);
  const isOrg = m.created_by === me;
  const c = { yes: 0, no: 0, maybe: 0, pending: 0 };
  for (const p of m.participants) c[p.rsvp] += 1;
  return { id: m.id, title: m.title, site_code: siteCodeOf(m.site_id), starts_at: m.starts_at, ends_at: m.ends_at, status: m.status, provider: m.provider,
    has_join: !!m.join_url, organizer: refOf(m.created_by), mine_role: mine?.role ?? (isOrg ? 'organizer' : 'none'), mine_rsvp: mine?.rsvp ?? (isOrg ? 'yes' : 'none'),
    counts: c, has_minutes: !!m.minutes, version: m.version };
};
const meetingDetail = (m: MockMeetingRow, me: string) => ({
  ...meetingSummary(m, me), body: m.body, site_id: m.site_id, join_url: m.join_url, location: m.location, cancelled_at: m.cancelled_at,
  participants: [...m.participants].sort((a, b) => (a.role === 'organizer' ? -1 : b.role === 'organizer' ? 1 : 0)).map((p) => ({ user: refOf(p.user_id), role: p.role, rsvp: p.rsvp, responded_at: p.responded_at })),
  minutes: m.minutes, minutes_at: m.minutes_at, minutes_by: m.minutes_by ? refOf(m.minutes_by) : null,
  decisions: m.decisions.map((d) => ({ ...d, created_by: refOf(d.created_by), linked_by: d.linked_by ? refOf(d.linked_by) : null })),
});
const myMeeting = (id: string, me: string) => O().meetings.find((m) => m.id === id && (m.created_by === me || m.participants.some((p) => p.user_id === me)));
const msgFeaturesState = () => ({ ...msgFeaturesDefault, ...(O().msgFeatures ?? {}), version: O().msgFeaturesVersion ?? 1, can_edit: isAdmin(), updated_at: O().msgFeaturesUpdated?.at ?? null, updated_by: O().msgFeaturesUpdated?.by ? refOf(O().msgFeaturesUpdated!.by) : null });
const lastOf = (t: MockThreadRow) => [t.original, ...t.replies].filter((x) => !x.system_kind).reduce((a, b) => (b.created_at >= a.created_at ? b : a), t.original);
function threadBody(t: MockThreadRow, me: string): MessageThread {
  // Original first, replies newest first.
  return { id: t.id, following: (O().threadFollows[me] ?? []).includes(t.id), parent_channel_id: t.parent_channel_id ?? null, root_message_id: t.root_message_id ?? null, kind: t.kind ?? 'direct', archived: !!t.archived, muted: (t.mutedBy ?? []).includes(me), subject: t.subject, participants: memberIdsOf(t).map(refOf), original: msgBody(t.original, t), replies: [...t.replies].reverse().map((x) => msgBody(x, t)), last_read_at: t.read[me] ?? null, pinned_ids: O().messagePins.filter((p) => p.thread_id === t.id && ![t.original, ...t.replies].find((x) => x.id === p.message_id)?.deleted_at).sort((a, b) => b.at.localeCompare(a.at)).map((p) => p.message_id), my_draft: draftOf(t, me), is_external: !!t.is_external } as MessageThread;
}
const unreadIn = (t: MockThreadRow, me: string) => [t.original, ...t.replies].some((x) => x.author !== me && (!t.read[me] || x.created_at > t.read[me]!));
function summary(t: MockThreadRow, me: string) {
  const last = lastOf(t), other = t.kind === 'channel' ? t.started_by : t.a === me ? t.b : t.a;
  const d = draftOf(t, me);
  return { id: t.id, kind: t.kind ?? 'direct', archived: !!t.archived, member_count: memberIdsOf(t).length, subject: t.subject, other: refOf(other), started_by_me: t.started_by === me, last_message_at: last.created_at, last_message_preview: last.deleted_at ? '' : last.body.replace(/\s+/g, ' ').slice(0, 140), last_author: refOf(last.author), reply_count: t.replies.length, unread: unreadIn(t, me), last_deleted: !!last.deleted_at, pinned: (O().threadPins[me] ?? []).includes(t.id), draft: d ? { body: d.body, updated_at: d.updated_at } : null, is_external: !!t.is_external };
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

// ---- 9631: Connect E2E encryption (0.15.9905). In-memory key directory; the mock never holds a private key.
const e2eFp = (s: string) => { let a = 0, b = 0; for (const c of s) { a = (a * 31 + c.charCodeAt(0)) >>> 0; b = (b * 17 + c.charCodeAt(0)) >>> 0; } const h = a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0'); return h.repeat(4); };
let e2eIdentity: { identity_public_key: string; identity_fingerprint: string; has_recovery_backup: boolean; created_at: string } | null = null;
let e2eBackup: string | null = null;
const e2eDeviceKeys = new Map<string, { device_public_key: string; device_signing_public_key: string; certificate: string }>();
const e2eDevices: { id: string; fingerprint: string; state: 'pending' | 'active' | 'revoked'; created_at: string; approved_at: string | null; revoked_at: string | null }[] = [];
const e2eThreads = new Map<string, { version: number; envelopes: Record<string, unknown>; created_at: string }[]>();
const e2eMsgs = new Map<string, { e2e: boolean; key_version: number | null }>();
const e2eThreadBody = (t: MockThreadRow, me: string) => {
  const base = threadBody(t, me);
  if (!e2eThreads.has(t.id)) return { ...base, e2e: false };
  const dec = (m: { id: string; body: string }) => { const em = e2eMsgs.get(m.id); return { ...m, e2e: em?.e2e ?? false, key_version: em?.key_version ?? null }; };
  return { ...base, e2e: true, original: dec(base.original), replies: base.replies.map(dec) };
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
  return { recipient_count: r.recipients.length, agree_count: agree, disagree_count: dis, pending_count: r.recipients.length - agree - dis };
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
    const all = mine(me).sort((a, b) => lastOf(b).created_at.localeCompare(lastOf(a).created_at)).map((t) => {
      const s = summary(t, me);
      return e2eThreads.has(t.id) ? { ...s, e2e: true, last_message_preview: '' } : { ...s, e2e: false };
    });
    if (pinsFeaturesState().enabled === true) all.sort((a, b) => Number(b.pinned) - Number(a.pinned));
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
  // ---- MSG-1 GAP-3 (2895): task proposals
  http.post(`${B}/messages/actions/:id/task-proposals`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), hit = findMsg(me, params.id as string);
    if (!hit || hit.x.deleted_at) return problem(404, 'not_found', 'Message not found');
    const b = (await request.json()) as { title?: string };
    const title = (b.title ?? '').trim() || hit.x.body.trim().slice(0, 200);
    if (!lenOk(title, 200)) return bad('/title', 'required');
    const r: MockTaskProposal = { id: crypto.randomUUID(), thread_id: hit.t.id, message_id: hit.x.id, proposed_by: me, title, status: 'pending', task_id: null, linked_by: null, linked_at: null, created_at: now() };
    O().taskProposals.push(r); save();
    return HttpResponse.json(r, { status: 201 });
  }),
  http.get(`${B}/messages/threads/:id/task-proposals`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    return HttpResponse.json(O().taskProposals.filter((r) => r.thread_id === t.id).sort((a, b) => b.created_at.localeCompare(a.created_at)));
  }),
  http.post(`${B}/messages/task-proposals/:id/withdraw`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), r = O().taskProposals.find((x) => x.id === params.id);
    if (!r || !thread(r.thread_id, me)) return problem(404, 'not_found', 'Proposal not found');
    if (r.proposed_by !== me) return problem(403, 'action_forbidden', 'Only the proposer withdraws');
    if (r.status !== 'pending') return bad('/status', 'invalid');
    r.status = 'withdrawn'; save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/messages/task-proposals/:id/link-task`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), r = O().taskProposals.find((x) => x.id === params.id);
    if (!r || !thread(r.thread_id, me)) return problem(404, 'not_found', 'Proposal not found');
    if (r.status !== 'pending') return bad('/status', 'invalid');
    const b = (await request.json()) as { task_id?: string };
    if (!b.task_id) return bad('/task_id', 'required');
    r.status = 'linked'; r.task_id = b.task_id; r.linked_by = me; r.linked_at = now(); save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/messages/task-proposals-for-task/:task_id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    return HttpResponse.json(O().taskProposals.filter((r) => r.task_id === params.task_id && r.status === 'linked' && !!thread(r.thread_id, me)));
  }),
  http.get(`${B}/messages/threads/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    return t ? HttpResponse.json(e2eThreadBody(t, me)) : problem(404, 'not_found', 'Thread not found');
  }),
  http.post(`${B}/messages/threads/:id/replies`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    if (e2eThreads.has(t.id)) return problem(403, 'action_forbidden', 'This thread is encrypted: send through the encrypted reply');
    if (t.archived) return problem(422, 'archived', 'The channel is archived');
    const b = (await request.json()) as { body?: string; attachment_ids?: string[]; links?: MockMsg['links'] };
    if (!lenOk(b.body, 5000)) return bad('/body', 'required');
    const at = now();
    t.replies.push({ id: crypto.randomUUID(), author: me, body: b.body, created_at: at, ...takeExtras(b) }); t.read[me] = at;
    if (O().messageDrafts[t.id]?.[me]) delete O().messageDrafts[t.id]![me]; // 8077: a send clears the draft (msg_reply)
    if (t.parent_channel_id && cthOn() && cthFeaturesState().follow_on_reply !== false) followAdd(me, t.id); save();
    return HttpResponse.json(threadBody(t, me), { status: 201 });
  }),
  http.post(`${B}/messages/threads/:id/read`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    t.read[me] = now(); save();
    return new HttpResponse(null, { status: 204 });
  }),

  // ---- M1 (0.15.8056): features, search, attachments, edit/delete/forward, per-message read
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
  http.get(`${B}/messages/search/features`, () => {
    const g = guard(); if (g) return g;
    const { enabled, fuzzy, max_results, min_query_length } = searchFeaturesState();
    return HttpResponse.json({ enabled, fuzzy, max_results, min_query_length });
  }),
  http.get(`${B}/settings/connect-search`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(searchFeaturesState());
  }),
  http.put(`${B}/settings/connect-search`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().searchFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().searchFeatures = { ...searchFeaturesDefault, ...(O().searchFeatures ?? {}), ...(b.value ?? {}) };
    O().searchFeaturesVersion = (O().searchFeaturesVersion ?? 1) + 1;
    O().searchFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(searchFeaturesState());
  }),
  http.get(`${B}/messages/search`, ({ request }) => {
    const g = guard(); if (g) return g;
    const sf = searchFeaturesState();
    if (sf.enabled !== true) return problem(403, 'feature_disabled', 'Chat search is off');
    const me = meId(), u = new URL(request.url), q = (u.searchParams.get('q') ?? '').trim().toLowerCase();
    if (q.length < sf.min_query_length) return HttpResponse.json({ hits: [], next_cursor: null, fuzzy: false });
    const threadId = u.searchParams.get('thread_id'), from = u.searchParams.get('from_user_id');
    const dateFrom = u.searchParams.get('date_from'), dateTo = u.searchParams.get('date_to'), has = u.searchParams.get('has');
    const hits = mine(me).filter((t) => !threadId || t.id === threadId)
      .flatMap((t) => [t.original, ...t.replies].filter((x) => !x.deleted_at && x.body.toLowerCase().includes(q)
        && (!from || x.author === from) && (!dateFrom || x.created_at.slice(0, 10) >= dateFrom) && (!dateTo || x.created_at.slice(0, 10) <= dateTo)
        && (has !== 'attachment' || (x.atts ?? []).length > 0) && (has !== 'link' || (x.links ?? []).length > 0) && (has !== 'voice' || (x.atts ?? []).some((a) => (a.mime_type ?? '').startsWith('audio/')))
      ).map((x) => {
        const i = x.body.toLowerCase().indexOf(q);
        return { message_id: x.id, thread_id: t.id, thread_subject: t.subject, body: x.body, ranges: i >= 0 ? [[i, i + q.length]] : [], created_at: x.created_at, author: refOf(x.author), fuzzy: false,
          has_attachment: (x.atts ?? []).length > 0, has_link: (x.links ?? []).length > 0, has_voice: (x.atts ?? []).some((a) => (a.mime_type ?? '').startsWith('audio/')) };
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, sf.max_results);
    return HttpResponse.json({ hits, next_cursor: null, fuzzy: false });
  }),
  http.get(`${B}/messages/pins/features`, () => {
    const g = guard(); if (g) return g;
    const { enabled, max_pinned_messages_per_thread, max_pinned_threads_per_user, channel_pinners, show_pin_event_in_thread } = pinsFeaturesState();
    return HttpResponse.json({ enabled, max_pinned_messages_per_thread, max_pinned_threads_per_user, channel_pinners, show_pin_event_in_thread });
  }),
  http.get(`${B}/settings/connect-advanced`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(advancedFeaturesState());
  }),
  http.put(`${B}/settings/connect-advanced`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().advancedFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().advancedFeatures = { ...advancedFeaturesDefault, ...(O().advancedFeatures ?? {}), ...(b.value ?? {}) };
    O().advancedFeaturesVersion = (O().advancedFeaturesVersion ?? 1) + 1;
    O().advancedFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(advancedFeaturesState());
  }),
  http.get(`${B}/settings/messaging-reactions`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(reactionsFeaturesState());
  }),
  http.put(`${B}/settings/messaging-reactions`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().reactionsFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().reactionsFeatures = { ...reactionsFeaturesDefault, ...(O().reactionsFeatures ?? {}), ...(b.value ?? {}) };
    O().reactionsFeaturesVersion = (O().reactionsFeaturesVersion ?? 1) + 1;
    O().reactionsFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(reactionsFeaturesState());
  }),
  http.get(`${B}/settings/connect-pins`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(pinsFeaturesState());
  }),
  http.put(`${B}/settings/connect-pins`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().pinsFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().pinsFeatures = { ...pinsFeaturesDefault, ...(O().pinsFeatures ?? {}), ...(b.value ?? {}) };
    O().pinsFeaturesVersion = (O().pinsFeaturesVersion ?? 1) + 1;
    O().pinsFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(pinsFeaturesState());
  }),
  http.post(`${B}/messages/actions/:id/pin`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (pinsFeaturesState().enabled !== true) return problem(403, 'feature_disabled', 'Pins are off');
    const me = meId(), b = (await request.json()) as { on?: boolean };
    const found = findMsg(me, String(params.id));
    if (!found) return problem(404, 'not_found', 'The message is not found');
    const { t, x } = found;
    if (t.archived) return problem(403, 'action_forbidden', 'An archived channel is read only');
    if (x.deleted_at) return bad('/on', 'invalid', 'A deleted message cannot be pinned');
    if (!isChannelPinner(t, me)) return problem(403, 'action_forbidden', 'Only a channel admin pins in this channel');
    const cur = O().messagePins.find((p) => p.message_id === x.id);
    const at = now();
    if (b.on === true) {
      const live = O().messagePins.filter((p) => p.thread_id === t.id);
      if (!cur && live.length >= pinsFeaturesState().max_pinned_messages_per_thread) return bad('/on', 'full', 'The pinned list is full; unpin something first.');
      O().messagePins = [...O().messagePins.filter((p) => p.message_id !== x.id), { message_id: x.id, thread_id: t.id, by: me, at }];
      if (pinsFeaturesState().show_pin_event_in_thread && !cur) t.replies.push({ id: crypto.randomUUID(), author: me, body: '', created_at: at, system_kind: 'pin', system_message_id: x.id });
    } else if (cur) {
      O().messagePins = O().messagePins.filter((p) => p.message_id !== x.id);
      if (pinsFeaturesState().show_pin_event_in_thread) t.replies.push({ id: crypto.randomUUID(), author: me, body: '', created_at: at, system_kind: 'unpin', system_message_id: x.id });
    }
    save();
    return HttpResponse.json(threadBody(t, me));
  }),
  http.post(`${B}/messages/threads/:id/pin`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (pinsFeaturesState().enabled !== true) return problem(403, 'feature_disabled', 'Pins are off');
    const me = meId(), b = (await request.json()) as { on?: boolean };
    const t = thread(String(params.id), me);
    if (!t) return problem(404, 'not_found', 'The thread is not found');
    const mine0 = O().threadPins[me] ?? [];
    if (b.on === true) {
      if (mine0.includes(t.id)) return new HttpResponse(null, { status: 204 });
      if (mine0.length >= pinsFeaturesState().max_pinned_threads_per_user) return bad('/on', 'full', 'The pinned list is full; unpin something first.');
      O().threadPins[me] = [t.id, ...mine0];
    } else {
      O().threadPins[me] = mine0.filter((x) => x !== t.id);
    }
    save();
    return new HttpResponse(null, { status: 204 });
  }),
  // ---- 8071: channel threads
  http.get(`${B}/messages/channel-threads/features`, () => {
    const g = guard(); if (g) return g;
    const { enabled, follow_on_reply, follow_on_start, follow_on_mention, show_reply_marks_in_flow, max_thread_panel_messages } = cthFeaturesState();
    return HttpResponse.json({ enabled, follow_on_reply, follow_on_start, follow_on_mention, show_reply_marks_in_flow, max_thread_panel_messages });
  }),
  http.get(`${B}/settings/connect-channel-threads`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(cthFeaturesState());
  }),
  http.put(`${B}/settings/connect-channel-threads`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().channelThreadsFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().channelThreadsFeatures = { ...cthFeaturesDefault, ...(O().channelThreadsFeatures ?? {}), ...(b.value ?? {}) };
    O().channelThreadsFeaturesVersion = (O().channelThreadsFeaturesVersion ?? 1) + 1;
    O().channelThreadsFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(cthFeaturesState());
  }),
  http.post(`${B}/messages/actions/:id/thread`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!cthOn()) return problem(403, 'feature_disabled', 'Channel threads are off');
    const me = meId(), found = findMsg(me, String(params.id));
    if (!found) return problem(404, 'not_found', 'The message is not found');
    const { t: flow, x } = found;
    if (flow.kind !== 'channel' || flow.parent_channel_id) return bad('/id', 'invalid', 'Only a channel flow message starts a thread');
    if (flow.archived) return problem(422, 'archived', 'The channel is archived');
    if (x.deleted_at) return bad('/id', 'invalid', 'A deleted message cannot start a thread');
    if (x.system_kind) return bad('/id', 'invalid', 'A system line cannot start a thread');
    const existing = O().threads.find((c) => c.parent_channel_id === flow.id && c.root_message_id === x.id);
    if (existing) return HttpResponse.json(threadBody(existing, me));
    const b = (await request.json()) as { body?: string };
    const at = now();
    const th: MockThreadRow = {
      id: crypto.randomUUID(), kind: 'channel', parent_channel_id: flow.id, root_message_id: x.id,
      subject: x.body.replace(/\s+/g, ' ').slice(0, 140), a: me, b: me, started_by: me, members: memberIdsOf(flow),
      original: { ...x }, replies: [], read: { [me]: at },
    };
    if (b.body?.trim()) th.replies.push({ id: crypto.randomUUID(), author: me, body: b.body.trim(), created_at: at });
    O().threads.push(th);
    if (cthFeaturesState().follow_on_start !== false) followAdd(me, th.id);
    save();
    return HttpResponse.json(threadBody(th, me));
  }),
  http.get(`${B}/messages/channels/:id/threads`, ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!cthOn()) return problem(403, 'feature_disabled', 'Channel threads are off');
    const me = meId(), ch = thread(String(params.id), me);
    if (!ch || ch.kind !== 'channel' || ch.parent_channel_id) return problem(404, 'not_found', 'Channel not found');
    const u = new URL(request.url).searchParams, filter = u.get('filter') ?? 'all';
    if (!['all', 'started', 'following'].includes(filter)) return bad('/filter', 'invalid', 'Unknown filter');
    if (u.get('cursor')) return bad('/cursor', 'invalid', 'Bad cursor');
    let rows = O().threads.filter((c) => c.parent_channel_id === ch.id);
    if (filter === 'started') rows = rows.filter((c) => c.started_by === me);
    if (filter === 'following') rows = rows.filter((c) => (O().threadFollows[me] ?? []).includes(c.id));
    const items = rows.map((c) => {
      const reps = c.replies.filter((r) => !r.system_kind && !r.deleted_at);
      return { thread_id: c.id, root_message_id: c.root_message_id ?? '', subject: c.subject, reply_count: reps.length,
        last_reply_at: reps.length ? reps[reps.length - 1]!.created_at : c.original.created_at, started_by: refOf(c.started_by), following: (O().threadFollows[me] ?? []).includes(c.id) };
    }).sort((a, b) => b.last_reply_at.localeCompare(a.last_reply_at));
    return HttpResponse.json({ items, next_cursor: null });
  }),
  http.post(`${B}/messages/threads/:id/follow`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!cthOn()) return problem(403, 'feature_disabled', 'Channel threads are off');
    const me = meId(), t = thread(String(params.id), me);
    if (!t || !t.parent_channel_id) return problem(404, 'not_found', 'The thread is not found');
    const b = (await request.json()) as { on?: boolean };
    O().threadFollows[me] = b.on === true ? [...new Set([...(O().threadFollows[me] ?? []), t.id])] : (O().threadFollows[me] ?? []).filter((x) => x !== t.id);
    save();
    return HttpResponse.json(threadBody(t, me));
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
  http.post(`${B}/messages/actions/:id/forward`, async ({ params, request }) => {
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
  http.post(`${B}/messages/actions/:id/read`, ({ params }) => {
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
  // ---- M3 (0.15.2120): meetings
  http.get(`${B}/meetings/features`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(meetingsFeaturesState());
  }),
  http.get(`${B}/settings/meetings-features`, () => {
    const g = guard(); if (g) return g; // any signed-in user reads it; can_edit marks the admin right
    return HttpResponse.json(meetingsFeaturesState());
  }),
  http.put(`${B}/settings/meetings-features`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().meetingsFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().meetingsFeatures = { ...meetingsFeaturesDefault, ...(O().meetingsFeatures ?? {}), ...(b.value ?? {}) };
    O().meetingsFeaturesVersion = (O().meetingsFeaturesVersion ?? 1) + 1;
    O().meetingsFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(meetingsFeaturesState());
  }),
  http.get(`${B}/meetings/presence`, ({ request }) => {
    const g = guard(); if (g) return g;
    const ids = (new URL(request.url).searchParams.get('users') ?? '').split(',').filter(Boolean).slice(0, 200);
    const out: Record<string, unknown> = {};
    for (const id of ids) { const pr = presenceOfUser(id); if (pr) out[id] = pr; }
    return HttpResponse.json(out);
  }),
  http.put(`${B}/me/presence`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!presOn()) return problem(403, 'forbidden', 'Presence is off'); // 8072: the master door
    const b = (await request.json()) as { status?: string; message?: string | null; until?: string | null };
    if (!b.status || !['available', 'busy', 'away', 'dnd'].includes(b.status)) return bad('/status', 'invalid');
    if (b.message != null && b.message.length > 140) return bad('/message', 'too_long');
    if (b.until && new Date(b.until).getTime() <= Date.now()) return bad('/until', 'in_the_past');
    O().presence[meId()] = { status: b.status, message: b.message ?? null, until: b.until ?? null, last_active: now() }; save();
    return new HttpResponse(null, { status: 204 });
  }),
  // 8072: the heartbeat; a no-op that writes no row while the door is off.
  http.post(`${B}/me/presence/touch`, () => {
    const g = guard(); if (g) return g;
    if (!presOn()) return new HttpResponse(null, { status: 204 });
    const me = meId();
    O().presence[me] = { status: O().presence[me]?.status ?? 'available', message: O().presence[me]?.message ?? null, until: O().presence[me]?.until ?? null, last_active: now() }; save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/messages/presence/features`, () => {
    const g = guard(); if (g) return g;
    const { enabled, away_after_minutes, offline_grace_seconds, default_visibility, show_last_seen } = presenceFeaturesState();
    return HttpResponse.json({ enabled, away_after_minutes, offline_grace_seconds, default_visibility, show_last_seen });
  }),
  http.get(`${B}/settings/connect-presence`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(presenceFeaturesState());
  }),
  http.put(`${B}/settings/connect-presence`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().presenceFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().presenceFeatures = { ...presenceFeaturesDefault, ...(O().presenceFeatures ?? {}), ...(b.value ?? {}) };
    O().presenceFeaturesVersion = (O().presenceFeaturesVersion ?? 1) + 1;
    O().presenceFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(presenceFeaturesState());
  }),
  http.get(`${B}/messages/external/features`, () => {
    const g = guard(); if (g) return g;
    const { enabled, allowed_inviter_roles, guest_session_days, email_bridge, digest_frequency, max_guests_per_channel } = externalFeaturesState();
    return HttpResponse.json({ enabled, allowed_inviter_roles, guest_session_days, email_bridge, digest_frequency, max_guests_per_channel });
  }),
  http.get(`${B}/settings/connect-external-channels`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(externalFeaturesState());
  }),
  http.put(`${B}/settings/connect-external-channels`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().externalFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().externalFeatures = { ...externalFeaturesDefault, ...(O().externalFeatures ?? {}), ...(b.value ?? {}) };
    O().externalFeaturesVersion = (O().externalFeaturesVersion ?? 1) + 1;
    O().externalFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(externalFeaturesState());
  }),
  // 8078: the members tab of an external channel. Guests read for every participant; the mail token and the invites
  // list only for a qualified inviter (the mock: the creator or an admin).
  http.get(`${B}/messages/threads/:id/external`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    if (!t.is_external) return problem(422, 'validation_failed', 'Not an external channel');
    const adm = t.started_by === me || isAdmin();
    const f = externalFeaturesState();
    return HttpResponse.json({
      is_external: true,
      mail_token: adm && f.email_bridge ? `mock-mail-token-${t.id.slice(0, 8)}` : null,
      guests: O().externalGuests[t.id] ?? [],
      invites: adm ? O().externalInvites.filter((i) => i.channel_id === t.id).map((i) => ({ id: i.id, email: i.email, created_at: i.created_at, accepted: i.accepted, revoked: i.revoked })) : null,
    });
  }),
  http.post(`${B}/messages/threads/:id/external/invites`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!extOn()) return problem(403, 'action_forbidden', 'External channels are off');
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    if (!t.is_external) return problem(422, 'validation_failed', 'Not an external channel');
    if (t.started_by !== me && !isAdmin()) return problem(403, 'action_forbidden', 'Not allowed to invite guests');
    const b = (await request.json()) as { email?: string };
    if (!b.email || !/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(b.email)) return bad('/email', 'invalid');
    if (O().externalInvites.some((i) => i.channel_id === t.id && i.email === b.email!.toLowerCase() && !i.accepted && !i.revoked)) return problem(409, 'duplicate', 'An open invitation exists');
    const inv = { id: crypto.randomUUID(), channel_id: t.id, email: b.email.toLowerCase(), created_at: now(), accepted: false, revoked: false };
    O().externalInvites.push(inv); save();
    return HttpResponse.json({ id: inv.id }, { status: 201 });
  }),
  http.post(`${B}/messages/external/invites/:inviteId/revoke`, ({ params }) => {
    const g = guard(); if (g) return g;
    const inv = O().externalInvites.find((i) => i.id === params.inviteId);
    if (!inv || inv.accepted || inv.revoked) return problem(404, 'not_found', 'No such live invite');
    inv.revoked = true; save();
    return HttpResponse.json({ ok: true }, { status: 201 });
  }),
  http.delete(`${B}/messages/threads/:id/external/guests/:userId`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    if (t.started_by !== me && !isAdmin()) return problem(403, 'action_forbidden', 'Not allowed to remove guests');
    const gu = (O().externalGuests[t.id] ?? []).find((x) => x.user_id === params.userId && !x.left);
    if (!gu) return problem(404, 'not_found', 'Not a guest of this channel');
    gu.left = true; save();
    return HttpResponse.json({ ok: true });
  }),
  // 8078: the public accept door. The mock token is the invite id; every failure of a bad or used token answers alike.
  http.post(`${B}/messages/external/accept`, async ({ request }) => {
    const b = (await request.json()) as { token?: string; display_name?: string; password?: string };
    const inv = O().externalInvites.find((i) => i.id === b.token);
    if (!inv || inv.accepted || inv.revoked || !extOn()) return problem(400, 'validation_failed', 'This invitation link is invalid or has already been used.');
    if (!b.display_name?.trim()) return bad('/display_name', 'required');
    if ((b.password ?? '').length < 8) return problem(422, 'weak_password', 'The password does not meet the policy.');
    inv.accepted = true;
    const uid = crypto.randomUUID();
    (O().externalGuests[inv.channel_id] ??= []).push({ user_id: uid, email: inv.email, display_name: b.display_name.trim(), left: false }); save();
    return HttpResponse.json({ created: true, channel_id: inv.channel_id });
  }),
  http.post(`${B}/messages/external-in`, () => HttpResponse.json({ status: 'refused', reason: 'unknown' })),
  http.get(`${B}/messages/drafts/features`, () => {
    const g = guard(); if (g) return g;
    const { enabled, max_draft_chars, save_debounce_ms } = draftsFeaturesState();
    return HttpResponse.json({ enabled, max_draft_chars, save_debounce_ms });
  }),
  http.get(`${B}/settings/connect-drafts`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(draftsFeaturesState());
  }),
  http.put(`${B}/settings/connect-drafts`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().draftsFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().draftsFeatures = { ...draftsFeaturesDefault, ...(O().draftsFeatures ?? {}), ...(b.value ?? {}) };
    O().draftsFeaturesVersion = (O().draftsFeaturesVersion ?? 1) + 1;
    O().draftsFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(draftsFeaturesState());
  }),
  http.get(`${B}/connect/ask/features`, () => {
    const g = guard(); if (g) return g;
    const { enabled, daily_questions_per_user, conversation_retention_days, allow_share_to_thread, modules_in_scope } = askFeaturesState();
    return HttpResponse.json({ enabled, daily_questions_per_user, conversation_retention_days, allow_share_to_thread, modules_in_scope });
  }),
  http.get(`${B}/settings/connect-ask`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(askFeaturesState());
  }),
  http.put(`${B}/settings/connect-ask`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().askFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().askFeatures = { ...askFeaturesDefault, ...(O().askFeatures ?? {}), ...(b.value ?? {}) };
    O().askFeaturesVersion = (O().askFeaturesVersion ?? 1) + 1;
    O().askFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(askFeaturesState());
  }),
  // 8080: queue a question. Mirrors the door: off 403; the daily cap 422; a stranger's conversation 403. (The View-scope
  // refusal is not modeled in the mock: a test pins a 403 on this endpoint with server.use for the no-access state.)
  http.post(`${B}/connect/ask/questions`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!askOn()) return problem(403, 'action_forbidden', 'Ask is off');
    const me = meId();
    const b = (await request.json()) as { thread_id?: string | null; question?: string };
    const q = (b.question ?? '').trim();
    if (!q) return bad('/question', 'required', 'The question is empty');
    const today = now().slice(0, 10);
    const askedToday = O().askMessages.filter((m) => m.role === 'question' && m.created_at.slice(0, 10) === today && O().askThreads.find((t) => t.id === m.thread_id)?.user_id === me).length;
    if (askedToday >= (askFeaturesState().daily_questions_per_user ?? 100)) return problem(422, 'validation_failed', 'The daily question limit is reached');
    let tid = b.thread_id ?? null;
    if (tid) {
      const th = O().askThreads.find((t) => t.id === tid);
      if (!th || th.user_id !== me) return problem(403, 'action_forbidden', 'Ask thread not found');
    } else {
      tid = crypto.randomUUID();
      O().askThreads.push({ id: tid, user_id: me, title: q.slice(0, 80), created_at: now(), last_message_at: now() });
    }
    const mid = crypto.randomUUID();
    O().askMessages.push({ id: mid, thread_id: tid, role: 'question', body: q, citations: [], created_at: now() });
    const th = O().askThreads.find((t) => t.id === tid)!; th.last_message_at = now(); save();
    return HttpResponse.json({ thread_id: tid, message_id: mid });
  }),
  http.get(`${B}/connect/ask/threads`, () => {
    const g = guard(); if (g) return g;
    const me = meId();
    return HttpResponse.json(O().askThreads.filter((t) => t.user_id === me)
      .sort((x, y) => y.last_message_at.localeCompare(x.last_message_at))
      .map((t) => ({ id: t.id, title: t.title, created_at: t.created_at, last_message_at: t.last_message_at, message_count: O().askMessages.filter((m) => m.thread_id === t.id).length })));
  }),
  http.get(`${B}/connect/ask/threads/:id/messages`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    const th = O().askThreads.find((t) => t.id === params.id);
    if (!th || th.user_id !== me) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json(O().askMessages.filter((m) => m.thread_id === th.id).sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id)));
  }),
  http.delete(`${B}/connect/ask/threads/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    const th = O().askThreads.find((t) => t.id === params.id);
    if (!th || th.user_id !== me) return problem(404, 'not_found', 'Not found');
    O().askThreads = O().askThreads.filter((t) => t.id !== th.id);
    O().askMessages = O().askMessages.filter((m) => m.thread_id !== th.id); save();
    return new HttpResponse(null, { status: 204 });
  }),
  // 8080: share an answer into a Connect thread (the ordinary reply door does the checks). Off or share-off 403; a
  // stranger's conversation, a question or a missing answer 404.
  http.post(`${B}/connect/ask/threads/:id/share`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!askOn()) return problem(403, 'action_forbidden', 'Ask is off');
    if (askFeaturesState().allow_share_to_thread === false) return problem(403, 'action_forbidden', 'Sharing answers into threads is off');
    const me = meId();
    const th = O().askThreads.find((t) => t.id === params.id);
    if (!th || th.user_id !== me) return problem(404, 'not_found', 'Not found');
    const b = (await request.json()) as { message_id?: string; target_thread_id?: string };
    const answer = O().askMessages.find((m) => m.id === b.message_id && m.thread_id === th.id && m.role === 'answer');
    if (!answer) return problem(404, 'not_found', 'Not found');
    const target = thread(b.target_thread_id as string, me);
    if (!target) return problem(404, 'not_found', 'Thread not found');
    if (target.archived) return problem(422, 'archived', 'The channel is archived');
    const sources = answer.citations.map((c) => `- ${c.label}: ${c.href}`).join('\n');
    const body = sources ? `${answer.body}\n\n${sources}` : answer.body;
    const at = now();
    target.replies.push({ id: crypto.randomUUID(), author: me, body, created_at: at }); target.read[me] = at; save();
    return HttpResponse.json({ thread_id: target.id, message_id: target.replies[target.replies.length - 1]!.id });
  }),
  // 8077: save (or, an empty body, clear) my draft. Mirrors the door: off 403, a stranger 404, archived/muted read-only
  // (a non-empty body 422; an empty still clears), over the character cap 422.
  http.put(`${B}/messages/threads/:id/draft`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!drOn()) return problem(403, 'action_forbidden', 'Drafts are off');
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    const b = (await request.json()) as { body?: string; attachment_ids?: string[] };
    if (typeof b.body !== 'string') return bad('/body', 'required');
    if (b.body.trim() === '') {
      if (O().messageDrafts[t.id]?.[me]) { delete O().messageDrafts[t.id]![me]; save(); }
      return HttpResponse.json(threadBody(t, me));
    }
    if (t.archived) return problem(422, 'validation_failed', 'The channel is archived');
    if ((t.mutedBy ?? []).includes(me)) return problem(422, 'validation_failed', 'The thread is muted');
    if (b.body.length > draftsFeaturesState().max_draft_chars) return problem(422, 'validation_failed', 'The draft is longer than the character limit');
    (O().messageDrafts[t.id] ??= {})[me] = { body: b.body, attachment_ids: b.attachment_ids ?? [], updated_at: now() }; save();
    return HttpResponse.json(threadBody(t, me));
  }),
  http.get(`${B}/messages/link-previews/features`, () => {
    const g = guard(); if (g) return g;
    const { enabled, max_previews_per_message, fetch_timeout_ms, cache_ttl_hours, allowed_schemes, blocked_domains, allowed_domains, show_images, previews_in_e2e_threads } = linkPreviewFeaturesState();
    return HttpResponse.json({ enabled, max_previews_per_message, fetch_timeout_ms, cache_ttl_hours, allowed_schemes, blocked_domains, allowed_domains, show_images, previews_in_e2e_threads });
  }),
  http.get(`${B}/settings/connect-link-previews`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(linkPreviewFeaturesState());
  }),
  http.put(`${B}/settings/connect-link-previews`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string; value?: Record<string, unknown> };
    if ((b.reason ?? '').trim().length < 3) return bad('/reason', 'required', 'A reason is required');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== (O().linkPreviewFeaturesVersion ?? 1)) return problem(412, 'version_conflict', 'The settings changed since you opened them');
    O().linkPreviewFeatures = { ...linkPreviewFeaturesDefault, ...(O().linkPreviewFeatures ?? {}), ...(b.value ?? {}) };
    O().linkPreviewFeaturesVersion = (O().linkPreviewFeaturesVersion ?? 1) + 1;
    O().linkPreviewFeaturesUpdated = { by: meId(), at: now() }; save();
    return HttpResponse.json(linkPreviewFeaturesState());
  }),
  http.post(`${B}/messages/:id/link-previews/hide`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!lpOn()) return problem(403, 'action_forbidden', 'Link previews are off');
    const me = meId(), found = findMsg(me, params.id as string);
    if (!found) return problem(404, 'not_found', 'The message is not available');
    if (found.x.author !== me) return problem(403, 'action_forbidden', 'Only the author hides a card');
    const b = (await request.json()) as { url_hash?: string; hidden?: boolean };
    if (typeof b.url_hash !== 'string' || typeof b.hidden !== 'boolean') return bad('/url_hash', 'required');
    const urls = (found.x.body.match(/https?:\/\/[^\s<>"']+/g) ?? []).map((u) => u.replace(/^[.,!?;:]+$/, '').replace(/([^.,!?;:])[.,!?;:]+$/, '$1'));
    let hit: string | undefined;
    for (const u of urls) { if (mockUrlHash(u) === b.url_hash || (await realUrlHash(u)) === b.url_hash) { hit = u; break; } }
    if (!hit) return bad('/url_hash', 'invalid', 'The link is not in this message');
    const cur = new Set(O().linkPreviewHides[found.x.id] ?? []);
    if (b.hidden) cur.add(hit); else cur.delete(hit);
    O().linkPreviewHides[found.x.id] = [...cur]; save();
    return HttpResponse.json(threadBody(found.t, me));
  }),
  // 2121: the site-level minutes reads. The mock shows any signed-in user the meetings of a site; the real doors check the
  // site's region against the session and write one audit row per read.
  http.get(`${B}/meetings/site/:siteId/minutes`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    const items = O().meetings.filter((m) => m.site_id === params.siteId)
      .sort((a, b) => (a.starts_at < b.starts_at ? 1 : -1))
      .map((m) => ({ id: m.id, title: m.title, starts_at: m.starts_at, ends_at: m.ends_at, status: m.status,
        has_minutes: !!m.minutes, minutes_at: m.minutes_at,
        mine: m.created_by === me || m.participants.some((p) => p.user_id === me) }));
    return HttpResponse.json({ items });
  }),
  http.get(`${B}/meetings/:id/site-view`, ({ params }) => {
    const g = guard(); if (g) return g;
    const m = O().meetings.find((x) => x.id === params.id);
    if (!m) return problem(404, 'not_found', 'The meeting is not available');
    return HttpResponse.json({ id: m.id, title: m.title, body: m.body, site_id: m.site_id, starts_at: m.starts_at, ends_at: m.ends_at,
      status: m.status, minutes: m.minutes, minutes_at: m.minutes_at,
      minutes_by: m.minutes_by ? { id: m.minutes_by, name: refOf(m.minutes_by).display_name } : null });
  }),
  http.get(`${B}/meetings`, ({ request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), u = new URL(request.url), past = u.searchParams.get('past') === 'true';
    const limit = Math.min(200, Math.max(1, Number(u.searchParams.get('limit') ?? 50) || 50));
    const siteId = u.searchParams.get('site_id');
    const nowIso = now();
    const mine = O().meetings.filter((m) => m.created_by === me || m.participants.some((p) => p.user_id === me))
      .filter((m) => !siteId || m.site_id === siteId)
      .filter((m) => past ? m.ends_at < nowIso : m.ends_at >= nowIso)
      .sort((a, b) => (a.starts_at < b.starts_at ? 1 : -1));
    return HttpResponse.json({ items: mine.slice(0, limit).map((m) => meetingSummary(m, me)), page: { limit, next_cursor: null } });
  }),
  http.post(`${B}/meetings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    if (!meetingsFeaturesState().enabled) return problem(403, 'action_forbidden', 'Meetings are off');
    const b = (await request.json()) as { title?: string; body?: string; site_id?: string | null; starts_at?: string; ends_at?: string; provider?: MockMeetingRow['provider']; join_url?: string | null; location?: string | null; participants?: { user_id: string; role?: 'required' | 'optional' }[] };
    if (!lenOk(b.title, 200)) return bad('/title', 'required');
    if (b.body != null && b.body.length > 5000) return bad('/body', 'too_long');
    if (!b.starts_at || !b.ends_at || !(new Date(b.ends_at) > new Date(b.starts_at))) return bad('/ends_at', 'invalid', 'The end must be after the start');
    const provider = b.provider ?? 'none';
    if (provider !== 'none') {
      if (!meetingsFeaturesState().allow_join_links) return bad('/join_url', 'forbidden', 'Join links are off');
      if (!b.join_url || !b.join_url.startsWith('https://')) return bad('/join_url', 'invalid', 'The join link must start with https://');
    }
    const ids = [...new Set((b.participants ?? []).map((p) => p.user_id))].filter((id) => id !== me);
    if (ids.length < 1) return bad('/participants', 'too_few', 'Pick at least one other person');
    if (ids.some((id) => !isActive(id))) return bad('/participants', 'invalid');
    const at = now();
    const m: MockMeetingRow = {
      id: crypto.randomUUID(), title: b.title.trim(), body: b.body ?? '', site_id: b.site_id ?? null,
      starts_at: b.starts_at, ends_at: b.ends_at, provider, join_url: provider === 'none' ? null : b.join_url ?? null, location: b.location ?? null,
      status: 'scheduled', version: 1, created_by: me, cancelled_at: null,
      participants: [{ user_id: me, role: 'organizer', rsvp: 'yes', responded_at: at },
        ...ids.map((id) => ({ user_id: id, role: (b.participants ?? []).find((p) => p.user_id === id)?.role ?? 'required' as const, rsvp: 'pending' as const, responded_at: null }))],
      minutes: null, minutes_at: null, minutes_by: null, decisions: [],
    };
    O().meetings.push(m); save();
    return HttpResponse.json(meetingDetail(m, me), { status: 201 });
  }),
  http.get(`${B}/meetings/:id`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), m = myMeeting(params.id as string, me);
    if (!m) return problem(404, 'not_found', 'Meeting not found');
    return HttpResponse.json(meetingDetail(m, me));
  }),
  http.patch(`${B}/meetings/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), m = myMeeting(params.id as string, me);
    if (!m) return problem(404, 'not_found', 'Meeting not found');
    if (m.created_by !== me) return problem(403, 'action_forbidden', 'Only the organizer');
    if (m.status === 'cancelled') return problem(403, 'action_forbidden', 'A cancelled meeting stays cancelled');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== m.version) return problem(412, 'version_conflict', 'The meeting changed since you opened it');
    const b = (await request.json()) as { title?: string; body?: string; site_id?: string | null; starts_at?: string; ends_at?: string; provider?: MockMeetingRow['provider']; join_url?: string | null; location?: string | null };
    if (!lenOk(b.title, 200)) return bad('/title', 'required');
    Object.assign(m, { title: b.title.trim(), body: b.body ?? m.body, site_id: b.site_id ?? null, starts_at: b.starts_at ?? m.starts_at, ends_at: b.ends_at ?? m.ends_at, provider: b.provider ?? m.provider, join_url: b.join_url ?? null, location: b.location ?? null, version: m.version + 1 });
    save();
    return HttpResponse.json(meetingDetail(m, me));
  }),
  http.post(`${B}/meetings/:id/cancel`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), m = myMeeting(params.id as string, me);
    if (!m) return problem(404, 'not_found', 'Meeting not found');
    if (m.created_by !== me) return problem(403, 'action_forbidden', 'Only the organizer');
    m.status = 'cancelled'; m.cancelled_at = now(); m.version += 1; save();
    return HttpResponse.json(meetingDetail(m, me));
  }),
  http.post(`${B}/meetings/:id/respond`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), m = myMeeting(params.id as string, me);
    if (!m) return problem(404, 'not_found', 'Meeting not found');
    const b = (await request.json()) as { rsvp?: 'yes' | 'no' | 'maybe' };
    if (!b.rsvp || !['yes', 'no', 'maybe'].includes(b.rsvp)) return bad('/rsvp', 'invalid');
    if (b.rsvp === 'maybe' && !meetingsFeaturesState().allow_maybe) return bad('/rsvp', 'forbidden', 'Maybe is off');
    const p = m.participants.find((x) => x.user_id === me);
    if (!p) return problem(403, 'action_forbidden', 'Only a participant answers');
    p.rsvp = b.rsvp; p.responded_at = now(); save();
    return HttpResponse.json(meetingDetail(m, me));
  }),
  http.put(`${B}/meetings/:id/minutes`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), m = myMeeting(params.id as string, me);
    if (!m) return problem(404, 'not_found', 'Meeting not found');
    if (m.created_by !== me && meetingsFeaturesState().minutes_edit !== 'participants') return problem(403, 'action_forbidden', 'Only the organizer edits the minutes');
    const want = Number((request.headers.get('if-match') ?? '').replace(/"/g, ''));
    if (want !== m.version) return problem(412, 'version_conflict', 'The meeting changed since you opened it');
    const b = (await request.json()) as { minutes?: string };
    if (typeof b.minutes !== 'string' || b.minutes.length > 20000) return bad('/minutes', 'too_long');
    m.minutes = b.minutes; m.minutes_at = now(); m.minutes_by = me; m.version += 1; save();
    return HttpResponse.json(meetingDetail(m, me));
  }),
  http.post(`${B}/meetings/:id/decisions`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), m = myMeeting(params.id as string, me);
    if (!m) return problem(404, 'not_found', 'Meeting not found');
    const b = (await request.json()) as { body?: string };
    if (!lenOk(b.body, 500)) return bad('/body', 'required');
    m.decisions.push({ id: crypto.randomUUID(), position: m.decisions.length + 1, body: b.body.trim(), task_id: null, created_by: me, created_at: now(), linked_by: null, linked_at: null });
    save();
    return HttpResponse.json(meetingDetail(m, me), { status: 201 });
  }),
  http.post(`${B}/meetings/decisions/:id/task`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    const m = O().meetings.find((x) => x.decisions.some((d) => d.id === (params.id as string)) && (x.created_by === me || x.participants.some((p) => p.user_id === me)));
    const d = m?.decisions.find((x) => x.id === (params.id as string));
    if (!m || !d) return problem(404, 'not_found', 'Decision not found');
    const b = (await request.json()) as { task_id?: string };
    if (!b.task_id) return bad('/task_id', 'required');
    d.task_id = b.task_id; d.linked_by = me; d.linked_at = now(); save();
    return new HttpResponse(null, { status: 204 });
  }),
  http.post(`${B}/messages/channels`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    if (!channelsFeaturesState().enabled) return problem(403, 'action_forbidden', 'Channels are off');
    const b = (await request.json()) as { member_ids?: string[]; subject?: string; body?: string; external?: boolean };
    if (!lenOk(b.subject, 200)) return bad('/subject', 'required');
    if (!lenOk(b.body, 5000)) return bad('/body', 'required');
    if (b.external === true && !extOn()) return problem(403, 'action_forbidden', 'External channels are off');
    const ids = [...new Set(b.member_ids ?? [])].filter((id) => id !== me);
    if (ids.length < 2) return bad('/member_ids', 'too_few', 'Pick at least two people');
    if (ids.some((id) => !isActive(id))) return bad('/member_ids', 'invalid');
    if (ids.length + 1 > (channelsFeaturesState().max_members ?? 50)) return bad('/member_ids', 'too_many');
    const at = now(), members = [me, ...ids], t: MockThreadRow = {
      id: crypto.randomUUID(), kind: 'channel', members, subject: b.subject.trim(), a: me, b: ids[0]!, started_by: me, is_external: b.external === true,
      original: { id: crypto.randomUUID(), author: me, body: b.body, created_at: at, ...takeExtras(b as { attachment_ids?: string[] }) }, replies: [],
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
    t.archived = b.archived === true;
    O().threads.forEach((c) => { if (c.parent_channel_id === t.id) c.archived = t.archived; }); save();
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

  // ---- 9631: Connect E2E encryption (0.15.9905). The key directory and the encrypted message doors.
  http.get(`${B}/messages/e2e/identity`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(e2eIdentity ? { has_identity: true, ...e2eIdentity }
      : { has_identity: false, identity_public_key: null, identity_fingerprint: null, has_recovery_backup: false, created_at: null });
  }),
  http.post(`${B}/messages/e2e/identity`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { identity_public_key?: string };
    if (!b.identity_public_key || b.identity_public_key.length < 40) return bad('/identity_public_key', 'required');
    if (e2eIdentity && e2eIdentity.identity_public_key !== b.identity_public_key) return problem(422, 'validation_failed', 'The identity key is already set');
    if (!e2eIdentity) e2eIdentity = { identity_public_key: b.identity_public_key, identity_fingerprint: e2eFp(b.identity_public_key), has_recovery_backup: false, created_at: now() };
    return HttpResponse.json({ has_identity: true, ...e2eIdentity }, { status: 201 });
  }),
  http.delete(`${B}/messages/e2e/identity`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { reason?: string };
    if (!b.reason || b.reason.trim().length < 3) return bad('/reason', 'required');
    const devices = e2eDevices.length;
    e2eIdentity = null; e2eBackup = null; e2eDevices.length = 0; e2eDeviceKeys.clear();
    return HttpResponse.json({ deleted: true, devices_deleted: devices, has_identity: false });
  }),
  http.post(`${B}/messages/e2e/identity/backup`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { recovery_backup?: string };
    if (!e2eIdentity || !b.recovery_backup) return problem(422, 'validation_failed', 'No identity to back up');
    e2eBackup = b.recovery_backup;
    e2eIdentity = { ...e2eIdentity, has_recovery_backup: true };
    return HttpResponse.json({ saved: true });
  }),
  http.get(`${B}/messages/e2e/identity/backup`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ has_recovery_backup: e2eBackup !== null, recovery_backup: e2eBackup });
  }),
  http.get(`${B}/messages/e2e/devices`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(e2eDevices);
  }),
  http.post(`${B}/messages/e2e/devices`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = (await request.json()) as { device_public_key?: string; device_signing_public_key?: string; certificate?: string };
    if (!b.device_public_key || !b.device_signing_public_key || !b.certificate) return bad('/device_public_key', 'required');
    const first = e2eDevices.length === 0;
    const d = { id: crypto.randomUUID(), fingerprint: e2eFp(b.device_public_key), state: (first ? 'active' : 'pending') as 'active' | 'pending', created_at: now(), approved_at: first ? now() : null, revoked_at: null };
    e2eDevices.push(d);
    e2eDeviceKeys.set(d.id, { device_public_key: b.device_public_key, device_signing_public_key: b.device_signing_public_key, certificate: b.certificate });
    return HttpResponse.json({ id: d.id }, { status: 201 });
  }),
  http.post(`${B}/messages/e2e/devices/:id/approve`, ({ params }) => {
    const g = guard(); if (g) return g;
    const d = e2eDevices.find((x) => x.id === params.id);
    if (!d) return problem(404, 'not_found', 'Device not found');
    if (d.state === 'revoked') return problem(422, 'validation_failed', 'A revoked device cannot be approved');
    d.state = 'active'; d.approved_at = now();
    return HttpResponse.json({ approved: true });
  }),
  http.post(`${B}/messages/e2e/devices/:id/revoke`, ({ params }) => {
    const g = guard(); if (g) return g;
    const d = e2eDevices.find((x) => x.id === params.id);
    if (!d) return problem(404, 'not_found', 'Device not found');
    d.state = 'revoked'; d.revoked_at = now();
    return HttpResponse.json({ revoked: true });
  }),
  http.get(`${B}/messages/e2e/directory`, ({ request }) => {
    const g = guard(); if (g) return g;
    const ids = (new URL(request.url).searchParams.get('user_ids') ?? '').split(',').filter(Boolean);
    const me = meId();
    // The mock carries state only: the directory answers for the signed-in user, with empty key material.
    const users = ids.filter((id) => id === me && e2eIdentity).map((id) => ({
      user_id: id, identity_public_key: e2eIdentity!.identity_public_key, identity_fingerprint: e2eIdentity!.identity_fingerprint,
      devices: e2eDevices.map((d) => ({ id: d.id, ...(e2eDeviceKeys.get(d.id) ?? { device_public_key: '', device_signing_public_key: '', certificate: '' }), state: d.state, created_at: d.created_at })),
    }));
    return HttpResponse.json({ users });
  }),
  http.post(`${B}/messages/threads/e2e`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const me = meId();
    const b = (await request.json()) as { thread_id?: string; to_user_id?: string; subject?: string; ciphertext?: string; key_version?: number; envelopes?: Record<string, unknown> };
    if (!lenOk(b.subject, 200) || !b.ciphertext || !b.to_user_id || b.to_user_id === me || !isActive(b.to_user_id)) return bad('/ciphertext', 'required');
    if (!canStart(me, b.to_user_id)) return problem(403, 'action_forbidden', 'You may write to your manager and your reports only');
    const at = now(), t: MockThreadRow = {
      id: b.thread_id ?? crypto.randomUUID(), subject: b.subject.trim(), a: me, b: b.to_user_id, started_by: me,
      original: { id: crypto.randomUUID(), author: me, body: b.ciphertext, created_at: at }, replies: [], read: { [me]: at, [b.to_user_id]: null },
    };
    O().threads.push(t); save();
    e2eThreads.set(t.id, [{ version: 1, envelopes: b.envelopes ?? {}, created_at: at }]);
    e2eMsgs.set(t.original.id, { e2e: true, key_version: 1 });
    return HttpResponse.json(e2eThreadBody(t, me), { status: 201 });
  }),
  http.post(`${B}/messages/threads/:id/e2e/upgrade`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    if (!e2eThreads.has(t.id)) e2eThreads.set(t.id, []);
    return HttpResponse.json(e2eThreadBody(t, me));
  }),
  http.get(`${B}/messages/threads/:id/e2e/keys`, ({ params }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    return HttpResponse.json({ versions: e2eThreads.get(t.id) ?? [] });
  }),
  http.post(`${B}/messages/threads/:id/e2e/keys`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    const b = (await request.json()) as { version?: number; envelopes?: Record<string, unknown> };
    const versions = e2eThreads.get(t.id) ?? [];
    if (!b.version || versions.some((v) => v.version === b.version)) return problem(422, 'validation_failed', 'The key version is wrong');
    versions.push({ version: b.version, envelopes: b.envelopes ?? {}, created_at: now() });
    e2eThreads.set(t.id, versions);
    return HttpResponse.json({ version: b.version });
  }),
  http.post(`${B}/messages/threads/:id/e2e/replies`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const me = meId(), t = thread(params.id as string, me);
    if (!t) return problem(404, 'not_found', 'Thread not found');
    if (!e2eThreads.has(t.id)) return problem(422, 'validation_failed', 'This thread is not encrypted');
    const b = (await request.json()) as { ciphertext?: string; key_version?: number };
    if (!b.ciphertext || !b.key_version) return bad('/ciphertext', 'required');
    const at = now();
    const m = { id: crypto.randomUUID(), author: me, body: b.ciphertext, created_at: at };
    t.replies.push(m); t.read[me] = at; save();
    e2eMsgs.set(m.id, { e2e: true, key_version: b.key_version });
    return HttpResponse.json(e2eThreadBody(t, me), { status: 201 });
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
