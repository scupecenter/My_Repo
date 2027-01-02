import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable, StreamableFile } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Injectable, StreamableFile } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { resolveMentions } from '../db/mentions';
import { ProblemException, problems } from '../common/problem';
import { resolveMentions } from '../common/mentions';
import { boolParam, oneParam, Query, TS_TEXT } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { matchRanges } from '../search/search-text';
import { parseIfMatch } from '../common/etag';
import { FeatureSettingsService, featuresBody } from '../platform/feature-settings.service';
import { sniffVoice } from './voice';
import { DbService } from '../db/db.service';
import { AccessService } from '../access/access.service';
import { APP_CONFIG, AppConfig } from '../config/config';
import { extractUrls, fetchPreview } from './link-previews';
import { applyContext, jobContext } from '../common/context';
import { attachmentHeader, cleanOriginalName } from '../documents/naming';
import { sniff } from '../documents/sniff';
import { StorageService, newObjectKey } from '../documents/storage.service';
import { MailService } from '../mail/mail.service';
import { PasswordService } from '../auth/password.service';
import { passwordPolicyErrors } from '../auth/password.policy';
import type { UserRef } from '../me/users.repo';
import type { UserRef } from '../users/users.repo';

/** FT-10 (0.15.4256): one file may be 25 MB at most, ten files on one message. */
export const CHAT_MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;

/** The documents sniffer knows no plain-text type, but chat allows txt/csv: a file with no NUL bytes that decodes as UTF-8 is text. */
function sniffMessageFile(buffer: Buffer, fileName: string): ReturnType<typeof sniff> {
  const sn = sniff(buffer, fileName);
  if (sn.ok || sn.reason !== 'unknown_type') return sn;
  if (buffer.subarray(0, 64 * 1024).includes(0)) return sn;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return { ok: true, ext: 'txt', mime: 'text/plain', image: false, video: false };
  } catch {
    return sn;
  }
}

// Record links ride the message as snapshot chips: the label is the sender's own text, stored as sent; the live keys are optional.
const linkSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('site'), label: z.string().trim().min(1).max(120), site_id: z.guid().optional() }).strict(),
  z.object({ kind: z.literal('register'), label: z.string().trim().min(1).max(120), register_key: z.string().trim().min(1).max(40).optional() }).strict(),
  z.object({ kind: z.literal('record'), label: z.string().trim().min(1).max(120), register_key: z.string().trim().min(1).max(40), entity_id: z.string().trim().min(1).max(120) }).strict(),
]);
const extrasSchema = {
  mention_user_ids: z.array(z.guid()).max(20).optional(),
  attachment_ids: z.array(z.guid()).max(MAX_ATTACHMENTS).optional(),
  links: z.array(linkSchema).max(10).optional(),
};
const proposeTaskSchema = z.object({ title: z.string().trim().min(1).max(200).optional() }).strict();
const linkTaskSchema = z.object({ task_id: z.guid() }).strict();

// M1 (8056): record chips of a message - a site, a register, or one record of a register.
  z.object({ kind: z.literal('site'), site_id: z.guid() }).strict(),
  z.object({ kind: z.literal('register'), register_key: z.string().trim().min(1).max(40) }).strict(),
  z.object({ kind: z.literal('record'), register_key: z.string().trim().min(1).max(40), entity_id: z.string().trim().min(1).max(120) }).strict(),
const startSchema = z.object({
  to_user_id: z.guid(),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  ...extrasSchema,
}).strict();
const replySchema = z.object({ body: z.string().trim().min(1).max(5000), ...extrasSchema }).strict();
const editSchema = z.object({ body: z.string().trim().min(1).max(5000) }).strict();
const forwardSchema = z.object({ to_user_id: z.guid() }).strict();
const channelStartSchema = z.object({
  member_ids: z.array(z.guid()).min(2).max(500),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(5000),
  external: z.boolean().optional(), // 8078: an external channel, irreversible (the door checks the switch and the right)
const memberSchema = z.object({ user_id: z.guid() }).strict();
const renameSchema = z.object({ subject: z.string().trim().min(1).max(200) }).strict();
const archiveSchema = z.object({ archived: z.boolean() }).strict();
const prefsSchema = z.object({ muted: z.boolean(), muted_until: z.iso.datetime().nullable().optional(), notify: z.enum(['all', 'first_unread']).optional() }).strict();
// Settings > Messaging (2100): the whole closed shape, every key optional (the door merges with what is in force).
const featuresBody = z.object({
  reason: z.string().trim().min(3).max(500),
  value: z.record(z.string(), z.unknown()),
}).strict();
// 8078: external channels.
const externalInviteSchema = z.object({ email: z.string().trim().email().max(320) }).strict();
const externalAcceptSchema = z.object({
  token: z.string().trim().min(10).max(200),
  display_name: z.string().trim().min(1).max(120),
  password: z.string().min(1).max(500),
}).strict();
const externalReceiveSchema = z.object({
  token: z.string().max(200),
  from: z.string().trim().min(3).max(320),
  subject: z.string().max(300).nullish(),
  body: z.string().max(20000).nullish(),

/** The external-channel mails (8078). The invite carries the link, which is the secret: sensitive, never logged (090). */
const EXTERNAL_MAIL = {
  invite: (channel: string, token: string) => ({
    kind: 'connect.external_invite',
    subject: `Workspace: you are invited to the channel "${channel}"`,
    sensitive: true,
    text:
      `Hello,

You are invited as a guest to the external channel "${channel}" in Workspace. Open this link once, choose your display name and password, and you will see exactly that channel:
` +
      `{{app_url}}/connect/accept/${token}

The link works once. You can also take part by replying to the channel's emails without signing in. If you did not expect this invitation, ignore this message.

      `تمت دعوتك ضيفًا إلى القناة الخارجية «${channel}» في نظام Workspace. افتح الرابط أعلاه مرة واحدة واختر اسمك الظاهر وكلمة المرور، وسترى تلك القناة فقط. الرابط يعمل مرة واحدة، ويمكنك أيضًا المشاركة بالرد على رسائل القناة البريدية دون تسجيل الدخول. إن لم تتوقع هذه الدعوة فتجاهل الرسالة.
`,
  }),
  digest: (name: string, channel: string, messages: { author: string; body: string }[]) => ({
    kind: 'connect.external_digest',
    subject: `Workspace: new messages in "${channel}"`,
    sensitive: false,
      `Hello ${name},

New messages in the external channel "${channel}":

` +
      messages.map((m) => `${m.author}: ${m.body}`).join('\n') +
      `

Open the app or reply to this email to answer.

رسائل جديدة في القناة الخارجية «${channel}». افتح التطبيق أو ردّ على هذا البريد للإجابة.
`,
  }),
};
const memberSchema = z.object({ user_id: z.guid() }).strict();
const renameSchema = z.object({ subject: z.string().trim().min(1).max(200) }).strict();
const archiveSchema = z.object({ archived: z.boolean() }).strict();
const prefsSchema = z.object({ muted: z.boolean(), muted_until: z.iso.datetime().nullable().optional() }).strict();
const reactSchema = z.object({ emoji: z.string().trim().min(1).max(16) }).strict();
const pinSchema = z.object({ on: z.boolean() }).strict();
// Link previews (8074): the sender's per-link removal, keyed by the link's hash (the door checks it against the body).
const hidePreviewSchema = z.object({ url_hash: z.string().regex(/^[0-9a-f]{64}$/), hidden: z.boolean() }).strict();
// Drafts (8077): the composer's autosave. An empty body clears the draft (the door deletes the row); the per-draft
// character cap lives in the guarded setting and the door enforces it, the 50000 here is the setting's own ceiling.
const draftPutSchema = z.object({ body: z.string().max(50000), attachment_ids: z.array(z.guid()).max(50).optional() }).strict();
const followSchema = z.object({ on: z.boolean() }).strict();
// Channel threads (8071): start from a flow message; the body is optional (an empty start only opens the panel).
const channelThreadStartSchema = z.object({ body: z.string().trim().min(1).max(5000).optional(), ...extrasSchema }).strict();
// Settings > Messaging (8056): the whole closed shape, every key optional (the door merges with what is in force).
/** The wire timestamp of a keyset cursor (common/cursor.ts TS_TEXT format). */
const TS_TEXT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

/** One chat-search hit of msg_search_json (8068). */
interface SearchHitRow {
  message_id: string;
  thread_id: string;
  thread_subject: string | null;
  author: { id: string; display_name: string; employee_id: string | null };
  created_at: string;
  body: string;
  fuzzy: boolean;
  has_attachment: boolean;
  has_link: boolean;
  has_voice: boolean;
}

export interface MessageContactsDto { manager: UserRef | null; reports: UserRef[]; can_message_anyone: boolean; open: boolean }
export interface MessageAttachmentDto { id: string; original_name: string; ext: string; mime_type: string; size_bytes: number }
interface MessageLinkDto { kind: 'site' | 'register' | 'record'; label: string; site_id?: string; register_key?: string; entity_id?: string }
interface MessageReadDto { user: UserRef; read_at: Date }
interface MessageReactionDto { emoji: string; count: number; mine: boolean; users: UserRef[] }
interface MessageItemDto {
  id: string;
  author: UserRef;
  created_at: Date;
  mentions: UserRef[];
  edited_at: Date | null;
  deleted: boolean;
  forwarded_from: string | null;
  attachments: MessageAttachmentDto[];
  links: MessageLinkDto[];
  read_by: MessageReadDto[];
  reactions: MessageReactionDto[];
  pinned: boolean;
  system_kind: 'pin' | 'unpin' | null;
  system_message_id: string | null;
  thread_mark: ChannelThreadMarkDto | null;
  link_previews: LinkPreviewCardDto[];
/** One preview card under a message (8074). state ready shows the card; pending shows a skeleton; failed and refused
 * render as a plain link. The sender-hidden cards never reach the payload (the door filters them). */
interface LinkPreviewCardDto {
  url: string;
  url_hash: string;
  state: 'pending' | 'ready' | 'failed' | 'refused';
  title: string | null;
  description: string | null;
  image_url: string | null;
  site_name: string | null;
  fetched_at: Date | null;
  /** web: fetched metadata. internal: a link into the PMIS itself, resolved from the app's own data per reader. */
  source: 'web' | 'internal';
  internal_kind: 'thread' | 'register-record' | 'dashboard' | 'shared-dashboard' | null;
  /** An internal card the reader has no View on: a generic card, never data (design 8074 item 4). */
  no_access: boolean;
/** The flow mark of a channel thread (8071): the thread row, its reply count and last reply, the latest three repliers. */
interface ChannelThreadMarkDto {
  reply_count: number;
  last_reply_at: Date;
  repliers: UserRef[];
/** A channel thread root row of the Threads view (8071). */
export interface ChannelThreadRootDto {
  root_message_id: string;
  subject: string;
  started_by: UserRef;
  following: boolean;
/** The caller's own unsent draft of a thread (8077): the composer's autosave, personal and private (the row's only
 * reader is its author). Restored into the composer on open; a send clears it. */
interface MessageDraftDto { body: string; attachment_ids: string[]; updated_at: Date }
/** The list-row mark of a draft (8077): the web prefixes the row's preview with "Draft:". */
interface MessageDraftMarkDto { body: string; updated_at: Date }
export interface MessageLinkDto { kind: 'site' | 'register' | 'record'; label: string; site_id?: string; register_key?: string; entity_id?: string }
export interface MessageReadDto { user: UserRef; read_at: Date }
export interface MessageItemDto {
export interface MessageThreadDto {
  id: string;
  kind: 'direct' | 'channel';
  archived: boolean;
  muted: boolean;
  notify: 'all' | 'first_unread';
  subject: string;
  participants: UserRef[];
  original: MessageItemDto;
  replies: MessageItemDto[];
  last_read_at: Date | null;
  pinned_ids: string[];
  following: boolean;
  parent_channel_id: string | null;
  root_message_id: string | null;
  my_draft: MessageDraftDto | null;
  is_external: boolean;
}
export interface MessageSearchHitDto { message_id: string; thread_id: string; subject: string; snippet: string; created_at: Date; author: UserRef }
export interface MessageThreadSummaryDto {
  id: string;
  kind: 'direct' | 'channel';
  archived: boolean;
  member_count: number;
  subject: string;
  other: UserRef;
  started_by_me: boolean;
  last_message_at: Date;
  last_message_preview: string;
  last_author: UserRef;
  reply_count: number;
  unread: boolean;
  last_deleted: boolean;
  pinned: boolean;
  draft: MessageDraftMarkDto | null;
  is_external: boolean;
}

const ref = (id: string, name: string, emp: string | null): UserRef => ({ id, display_name: name, employee_id: emp });
/** 8072: the door's per-user snapshots, keyed by user id (empty while the door is off). */
type PresenceRow = Record<string, { status: string; message: string | null; last_active_at?: string | null }>;
/** 8072: attach the presence snapshot when the door knows the user; the ref stays untouched otherwise. */
const withPresence = (u: UserRef, map: PresenceRow): UserRef => (map[u.id] ? { ...u, presence: map[u.id] } : u);

interface SummaryRow {
  id: string;
  kind: 'direct' | 'channel';
  archived: boolean;
  member_count: bigint;
  subject: string;
  started_by_me: boolean;
  last_message_at: Date;
  pinned: boolean;
  cursor_ts: string;
  reply_count: bigint;
  unread: boolean;
  other_id: string;
  other_name: string;
  other_emp: string | null;
  last_body: string;
  last_deleted: boolean;
  author_id: string;
  author_name: string;
  author_emp: string | null;
  draft_body: string | null;
  draft_updated_at: Date | null;
  is_external: boolean;
}

export interface MessageTaskProposalDto {
  id: string; thread_id: string; message_id: string; title: string; status: 'pending' | 'linked' | 'withdrawn';
  task_id: string | null; proposed_by: string; linked_by: string | null; linked_at: Date | null; created_at: Date;
}

@Injectable()

export class MessagesService extends FeatureSettingsService {
  constructor(
    db: DbService,
    private readonly storage: StorageService,
    stepUp: StepUpService,
    private readonly access: AccessService,
    private readonly mail: MailService,
    private readonly passwords: PasswordService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    super(db, stepUp, {
      stateSql: Prisma.sql`SELECT messaging_features_state() AS r`,
      saveSql: (value, reason, etag) =>
        Prisma.sql`SELECT admin_set_messaging_features(${JSON.stringify(value)}::jsonb, ${reason}::text, ${etag}::int) AS r`,
    });
  }
export class MessagesService {
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
  ) {}

  async contacts(auth: AuthContext): Promise<MessageContactsDto> {
    const mgr = await this.db.tx.$queryRaw<{ id: string; display_name: string; emp: string | null }[]>`
      SELECT m.id::text AS id, m.display_name, trim(m.employee_id) AS emp FROM users u JOIN users m ON m.id = u.manager_id
      WHERE u.id = ${auth.user.id}::uuid AND m.status = 'active'`;
    const reports = await this.db.tx.$queryRaw<{ id: string; display_name: string; emp: string | null }[]>`
      SELECT r.id::text AS id, r.display_name, trim(r.employee_id) AS emp FROM users r
      WHERE r.manager_id = ${auth.user.id}::uuid AND r.status = 'active' ORDER BY r.display_name, r.id::text`;
    const m = mgr[0];
    const openRows = await this.db.tx.$queryRaw<{ open: boolean }[]>`SELECT messaging_open() AS open`;
    // 8072: presence rides each contact ref (one door call for the manager and the reports).
    const presence = await this.presenceMap([m?.id, ...reports.map((r) => r.id)]);
    return {
      manager: m ? withPresence(ref(m.id, m.display_name, m.emp), presence) : null,
      reports: reports.map((r) => withPresence(ref(r.id, r.display_name, r.emp), presence)),
      can_message_anyone: auth.state.isAdmin,
      open: openRows[0]?.open === true,
    };
  }

  async list(auth: AuthContext, q: Query): Promise<{ items: MessageThreadSummaryDto[]; page: { limit: number; next_cursor: string | null }; unread_total: number }> {
    const limit = parseLimit(oneParam(q, 'limit'));
    const rawCursor = oneParam(q, 'cursor');
    // decodeCursor throws on an arity mismatch (it never returns null for a present cursor), so try the
    // pinned 3-part shape first and fall back to the plain 2-part shape; a cursor of neither shape
    // throws the 400 from the second decode.
    let cursor: string[] | null = null;
    if (rawCursor) {
      try { cursor = decodeCursor(rawCursor, 3); } catch { cursor = decodeCursor(rawCursor, 2); }
    }
    const unreadOnly = boolParam(q, 'unread') === true;
    const me = auth.user.id;
    const unreadSql = Prisma.sql`EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id AND m.author_id <> ${me}::uuid
      AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at))`;
    if (cursor) {
      // The id is the last part in both shapes (2-part: [ts, id]; pinned 3-part: [flag, ts, id]).
      const ts = cursor[cursor.length - 2]!;
      const id = cursor[cursor.length - 1]!;
      const flagOk = cursor.length === 2 || cursor[0] === '0' || cursor[0] === '1';
      if (!flagOk || !TS_TEXT_RE.test(ts) || !uuidSchema.safeParse(id).success) throw problems.badRequest('The cursor is not valid.');
    }
    const pinsOpen = await this.pinsOpen();
    // 8077: the caller's own drafts mark their rows (one LEFT JOIN; the door's RLS already scopes the rows to the caller).
    const draftsOpen = await this.draftsOpen();
    // With pins on the list is two groups (pinned first, each group by latest activity), so the cursor gains the group flag.
    const page = cursor
      ? pinsOpen && cursor.length === 3
        ? Prisma.sql`AND ((pr.pinned_at IS NOT NULL)::int, t.last_message_at, t.id) < (${cursor[0] as string}::int, ${cursor[1] as string}::timestamptz, ${cursor[2] as string}::uuid)`
        : Prisma.sql`AND (t.last_message_at, t.id) < (${cursor[cursor.length - 2] as string}::timestamptz, ${cursor[cursor.length - 1] as string}::uuid)`
      : Prisma.empty;
    const rows = await this.db.tx.$queryRaw<SummaryRow[]>(Prisma.sql`
      SELECT t.id::text AS id, t.subject, t.kind, (t.archived_at IS NOT NULL) AS archived, t.is_external,
             (t.created_by = ${me}::uuid) AS started_by_me, t.last_message_at,
      SELECT t.id::text AS id, t.subject, t.kind, (t.archived_at IS NOT NULL) AS archived,
             ${Prisma.raw(TS_TEXT('t.last_message_at'))} AS cursor_ts,
             (SELECT count(*) FROM messages m WHERE m.thread_id = t.id AND NOT m.is_original) AS reply_count,
             (SELECT count(*) FROM message_participants mp WHERE mp.thread_id = t.id AND mp.left_at IS NULL) AS member_count,
             ${unreadSql} AS unread,
             coalesce(o.id, cu.id)::text AS other_id, coalesce(o.display_name, cu.display_name) AS other_name, trim(coalesce(o.employee_id, cu.employee_id)) AS other_emp,
             lm.body AS last_body, (lm.deleted_at IS NOT NULL) AS last_deleted, la.id::text AS author_id, la.display_name AS author_name, trim(la.employee_id) AS author_emp,
             ${pinsOpen ? Prisma.sql`coalesce(pr.pinned_at IS NOT NULL, false)` : Prisma.sql`false`} AS pinned,
             ${draftsOpen ? Prisma.sql`d.body` : Prisma.sql`NULL`} AS draft_body,
             ${draftsOpen ? Prisma.sql`d.updated_at` : Prisma.sql`NULL::timestamptz`} AS draft_updated_at
             lm.body AS last_body, (lm.deleted_at IS NOT NULL) AS last_deleted, la.id::text AS author_id, la.display_name AS author_name, trim(la.employee_id) AS author_emp
      FROM message_threads t
      JOIN message_participants p ON p.thread_id = t.id AND p.user_id = ${me}::uuid AND p.left_at IS NULL
      LEFT JOIN message_thread_prefs pr ON pr.thread_id = t.id AND pr.user_id = ${me}::uuid
      LEFT JOIN message_participants po ON po.thread_id = t.id AND po.user_id <> ${me}::uuid AND po.left_at IS NULL AND t.kind = 'direct'
      LEFT JOIN users o ON o.id = po.user_id
      JOIN users cu ON cu.id = t.created_by
      JOIN LATERAL (SELECT m.body, m.author_id, m.deleted_at FROM messages m WHERE m.thread_id = t.id AND m.system_kind IS NULL ORDER BY m.created_at DESC, m.id DESC LIMIT 1) lm ON true
      JOIN LATERAL (SELECT m.body, m.author_id, m.deleted_at FROM messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) lm ON true
      JOIN users la ON la.id = lm.author_id
      ${draftsOpen ? Prisma.sql`LEFT JOIN message_drafts d ON d.thread_id = t.id AND d.user_id = ${me}::uuid` : Prisma.empty}
      WHERE ${unreadOnly ? unreadSql : Prisma.sql`true`} ${page}
      ORDER BY ${pinsOpen ? Prisma.sql`(pr.pinned_at IS NOT NULL) DESC, ` : Prisma.empty}t.last_message_at DESC, t.id DESC LIMIT ${limit + 1}`);
    const total = await this.db.tx.$queryRaw<{ n: bigint }[]>(Prisma.sql`
      SELECT count(*) AS n FROM message_threads t JOIN message_participants p ON p.thread_id = t.id AND p.user_id = ${me}::uuid
      WHERE ${unreadSql}`);
    // 8072: one door call for every person the page shows (the direct partner on each row).
    const presence = await this.presenceMap(rows.map((r) => r.other_id));
    const items = rows.slice(0, limit).map((r): MessageThreadSummaryDto => ({
      id: r.id,
      kind: r.kind,
      archived: r.archived,
      is_external: r.is_external === true,
      member_count: Number(r.member_count),
      subject: r.subject,
      other: withPresence(ref(r.other_id, r.other_name, r.other_emp), presence),
      started_by_me: r.started_by_me,
      last_message_at: r.last_message_at,
      last_message_preview: r.last_deleted ? '' : r.last_body.length > 140 ? r.last_body.slice(0, 139) + '…' : r.last_body,
      last_author: ref(r.author_id, r.author_name, r.author_emp),
      reply_count: Number(r.reply_count),
      unread: r.unread,
      last_deleted: r.last_deleted,
      pinned: r.pinned === true,
      draft: r.draft_body != null && r.draft_updated_at != null ? { body: r.draft_body, updated_at: r.draft_updated_at } : null,
    }));
    const last = rows[limit - 1];
    return {
      items,
      page: { limit, next_cursor: rows.length > limit && last ? encodeCursor(pinsOpen ? [last.pinned ? '1' : '0', last.cursor_ts, last.id] : [last.cursor_ts, last.id]) : null },
      unread_total: Number(total[0]?.n ?? 0),
    };
  }

  /** The thread as the caller may see it (row-level security): null for a stranger or an unknown id. */
  async thread(auth: AuthContext, id: string): Promise<MessageThreadDto | null> {
    if (!uuidSchema.safeParse(id).success) return null;
    // 8071: a channel thread has no participant rows of its own - participation, last_read and the mute pref come from
    // its parent channel (coalesce). For ordinary threads coalesce(parent, id) is the thread itself: the read is unchanged.
    const t = await this.db.tx.$queryRaw<{ id: string; subject: string; kind: 'direct' | 'channel'; archived: boolean; is_external: boolean; last_read_at: Date | null; muted: boolean; parent_channel_id: string | null; root_message_id: string | null; following: boolean }[]>`
      SELECT t.id::text AS id, t.subject, t.kind, (t.archived_at IS NOT NULL) AS archived, t.is_external, p.last_read_at,
             coalesce(pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now()), false) AS muted,
             t.parent_channel_id::text, t.root_message_id::text,
             coalesce(pr2.followed_at IS NOT NULL, false) AS following
      FROM message_threads t
      JOIN message_participants p ON p.thread_id = coalesce(t.parent_channel_id, t.id) AND p.user_id = ${auth.user.id}::uuid AND p.left_at IS NULL
      LEFT JOIN message_thread_prefs pr ON pr.thread_id = coalesce(t.parent_channel_id, t.id) AND pr.user_id = ${auth.user.id}::uuid
      LEFT JOIN message_thread_prefs pr2 ON pr2.thread_id = t.id AND pr2.user_id = ${auth.user.id}::uuid
      WHERE t.id = ${id}::uuid`;
    const t = await this.db.tx.$queryRaw<{ id: string; subject: string; kind: 'direct' | 'channel'; archived: boolean; last_read_at: Date | null; muted: boolean; notify: 'all' | 'first_unread' }[]>`
      SELECT t.id::text AS id, t.subject, t.kind, (t.archived_at IS NOT NULL) AS archived, p.last_read_at,
             coalesce(pr.muted AND (pr.muted_until IS NULL OR pr.muted_until > now()), false) AS muted, coalesce(pr.notify, 'all') AS notify
      JOIN message_participants p ON p.thread_id = t.id AND p.user_id = ${auth.user.id}::uuid AND p.left_at IS NULL
      LEFT JOIN message_thread_prefs pr ON pr.thread_id = t.id AND pr.user_id = ${auth.user.id}::uuid
    const head = t[0];
    if (!head) return null;
    const people = await this.db.tx.$queryRaw<{ id: string; display_name: string; emp: string | null }[]>`
      SELECT u.id::text AS id, u.display_name, trim(u.employee_id) AS emp FROM message_participants p JOIN users u ON u.id = p.user_id
      WHERE p.thread_id = ${head.parent_channel_id ?? id}::uuid AND p.left_at IS NULL ORDER BY (u.id = ${auth.user.id}::uuid) DESC, u.display_name`;
    const msgs = await this.db.tx.$queryRaw<{ id: string; body: string; created_at: Date; is_original: boolean; edited_at: Date | null; deleted_at: Date | null; forwarded_from: string | null; aid: string; aname: string; aemp: string | null; system_kind: string | null; system_message_id: string | null; pinned: boolean; pinned_at: Date | null }[]>`
      SELECT m.id::text AS id, m.body, m.created_at, m.is_original, m.edited_at, m.deleted_at, m.forwarded_from::text, u.id::text AS aid, u.display_name AS aname, trim(u.employee_id) AS aemp,
             m.system_kind::text, m.system_message_id::text, (pin.message_id IS NOT NULL) AS pinned, pin.created_at AS pinned_at
      FROM messages m JOIN users u ON u.id = m.author_id
      LEFT JOIN message_pins pin ON pin.message_id = m.id
      WHERE (m.thread_id = ${id}::uuid ${head.root_message_id ? Prisma.sql`OR m.id = ${head.root_message_id}::uuid` : Prisma.empty})
      WHERE p.thread_id = ${id}::uuid AND p.left_at IS NULL ORDER BY (u.id = ${auth.user.id}::uuid) DESC, u.display_name`;
    const msgs = await this.db.tx.$queryRaw<{ id: string; body: string; created_at: Date; is_original: boolean; edited_at: Date | null; deleted_at: Date | null; forwarded_from: string | null; aid: string; aname: string; aemp: string | null }[]>`
      SELECT m.id::text AS id, m.body, m.created_at, m.is_original, m.edited_at, m.deleted_at, m.forwarded_from::text, u.id::text AS aid, u.display_name AS aname, trim(u.employee_id) AS aemp
      FROM messages m JOIN users u ON u.id = m.author_id WHERE m.thread_id = ${id}::uuid
      ORDER BY m.is_original DESC, m.created_at DESC, m.id DESC`;
    const mids = msgs.map((m) => m.id);
    const mentioned = mids.length ? await this.db.tx.$queryRaw<{ mid: string; uid: string; name: string; emp: string | null }[]>(Prisma.sql`
      SELECT m.id::text AS mid, u.id::text AS uid, u.display_name AS name, trim(u.employee_id) AS emp
      FROM messages m JOIN users u ON u.id = ANY (m.mention_user_ids) WHERE m.id = ANY (${mids}::uuid[])`) : [];
    const atts = await this.db.tx.$queryRaw<{ message_id: string; id: string; original_name: string; ext: string; mime_type: string; size_bytes: bigint }[]>`
      SELECT a.message_id::text, a.id::text, a.original_name, a.ext, a.mime_type, a.size_bytes FROM message_attachments a
      JOIN messages m ON m.id = a.message_id WHERE m.id = ANY (${mids}::uuid[]) ORDER BY a.created_at, a.id::text`;
    const lnks = await this.db.tx.$queryRaw<{ message_id: string; link_kind: 'site' | 'register' | 'record'; site_id: string | null; register_key: string | null; entity_id: string | null; label: string }[]>`
      SELECT l.message_id::text, l.link_kind, l.site_id::text, l.register_key, l.entity_id, l.label FROM message_links l
      JOIN messages m ON m.id = l.message_id WHERE m.id = ANY (${mids}::uuid[]) ORDER BY l.position`;
    const showReacts = await this.reactionsOpen();
    const reacts = showReacts
      ? await this.db.tx.$queryRaw<{ message_id: string; uid: string; uname: string; uemp: string | null; emoji: string; created_at: Date }[]>`
          SELECT r.message_id::text, r.user_id::text AS uid, u.display_name AS uname, trim(u.employee_id) AS uemp, r.emoji, r.created_at
          FROM message_reactions r JOIN messages m ON m.id = r.message_id JOIN users u ON u.id = r.user_id
          WHERE m.id = ANY (${mids}::uuid[]) ORDER BY r.created_at, r.user_id::text`
      : [];
    const reactionsOf = (mid: string, deleted: boolean): MessageReactionDto[] => {
      if (deleted) return [];
      const mine = (r: (typeof reacts)[number]) => r.uid === auth.user.id;
      const rows = reacts.filter((r) => r.message_id === mid);
      const byEmoji = new Map<string, (typeof reacts)[number][]>();
      for (const r of rows) { const g = byEmoji.get(r.emoji) ?? []; g.push(r); byEmoji.set(r.emoji, g); }
      return [...byEmoji.entries()].map(([emoji, g]) => ({
        emoji, count: g.length, mine: g.some(mine), users: g.map((r) => ref(r.uid, r.uname, r.uemp)),
      }));
    };
    const showReads = await this.showReadState();
    const reads = showReads
      ? await this.db.tx.$queryRaw<{ message_id: string; uid: string; uname: string; uemp: string | null; read_at: Date }[]>`
          SELECT r.message_id::text, u.id::text AS uid, u.display_name AS uname, trim(u.employee_id) AS uemp, r.read_at FROM message_reads r
          JOIN messages m ON m.id = r.message_id JOIN users u ON u.id = r.user_id WHERE m.id = ANY (${mids}::uuid[]) ORDER BY r.read_at, r.user_id::text`
    // 8071: flow marks on a top channel's messages, and the panel cap on a channel thread's replies. One features read
    // serves both; when the module is off the marks stay empty and the cap does not apply (the doors refuse the panel anyway).
    const cth = await this.channelThreadsFeatures().catch(() => null);
    const cthOpen = cth?.enabled === true;
    const showMarks = cthOpen && cth?.show_reply_marks_in_flow === true && head.kind === 'channel' && !head.parent_channel_id;
    const panelCap = typeof cth?.max_thread_panel_messages === 'number' ? (cth.max_thread_panel_messages as number) : 200;
    const markRows = showMarks && mids.length ? await this.db.tx.$queryRaw<{ root_id: string; thread_id: string; reply_count: bigint; last_reply_at: Date }[]>(Prisma.sql`
      SELECT ct.root_message_id::text AS root_id, ct.id::text AS thread_id,
             (SELECT count(*) FROM messages r WHERE r.thread_id = ct.id AND r.deleted_at IS NULL AND r.system_kind IS NULL) AS reply_count,
             ct.last_message_at
      FROM message_threads ct JOIN messages rm ON rm.id = ct.root_message_id AND rm.deleted_at IS NULL
      WHERE ct.root_message_id = ANY (${mids}::uuid[])`) : [];
    const markThreadIds = markRows.map((r) => r.thread_id);
    const replierRows = markThreadIds.length ? await this.db.tx.$queryRaw<{ thread_id: string; uid: string; uname: string; uemp: string | null }[]>(Prisma.sql`
      SELECT DISTINCT ON (r.thread_id, r.author_id) r.thread_id::text AS thread_id, u.id::text AS uid, u.display_name AS uname, trim(u.employee_id) AS uemp
      FROM messages r JOIN users u ON u.id = r.author_id
      WHERE r.thread_id = ANY (${markThreadIds}::uuid[]) AND r.deleted_at IS NULL AND r.system_kind IS NULL
      ORDER BY r.thread_id, r.author_id, r.created_at DESC, r.id DESC`) : [];
    const marks = new Map<string, ChannelThreadMarkDto>();
    for (const r of markRows) {
      marks.set(r.root_id, {
        thread_id: r.thread_id,
        reply_count: Number(r.reply_count),
        last_reply_at: r.last_reply_at,
        repliers: replierRows.filter((x) => x.thread_id === r.thread_id).slice(0, 3).map((x) => ref(x.uid, x.uname, x.uemp)),
      });
    }
    // 8074: one read-door call per 50 messages for the preview cards; empty while the door is off.
    const previews = await this.linkPreviewsMap(mids, auth);
    const item = (m: (typeof msgs)[number]): MessageItemDto => ({
      id: m.id,
      author: ref(m.aid, m.aname, m.aemp),
      body: m.deleted_at ? '' : m.body,
      created_at: m.created_at,
      edited_at: m.deleted_at ? null : m.edited_at,
      deleted: m.deleted_at !== null,
      forwarded_from: m.forwarded_from,
      mentions: mentioned.filter((x) => x.mid === m.id).map((x) => ref(x.uid, x.name, x.emp)),
      attachments: atts.filter((a) => a.message_id === m.id && m.deleted_at === null).map((a) => ({ id: a.id, original_name: a.original_name, ext: a.ext, mime_type: a.mime_type, size_bytes: Number(a.size_bytes) })),
      links: lnks.filter((l) => l.message_id === m.id).map((l): MessageLinkDto => (l.link_kind === 'site'
        ? { kind: 'site', label: l.label, site_id: l.site_id ?? undefined }
        : l.link_kind === 'register'
          ? { kind: 'register', label: l.label, register_key: l.register_key ?? undefined }
          : { kind: 'record', label: l.label, register_key: l.register_key ?? undefined, entity_id: l.entity_id ?? undefined })),
      read_by: reads.filter((r) => r.message_id === m.id).map((r) => ({ user: ref(r.uid, r.uname, r.uemp), read_at: r.read_at })),
      reactions: reactionsOf(m.id, m.deleted_at !== null),
      pinned: m.pinned === true && m.deleted_at === null,
      system_kind: (m.system_kind as 'pin' | 'unpin' | null) ?? null,
      system_message_id: m.system_message_id ?? null,
      thread_mark: marks.get(m.id) ?? null,
      link_previews: (previews[m.id] ?? []) as LinkPreviewCardDto[],
    });
    // 8071: in a channel thread the panel's top message is the root (it lives in the channel flow); everything else is a
    // reply of the thread row, newest first, capped at max_thread_panel_messages.
    const rootId = head.root_message_id;
    const original = rootId ? msgs.find((m) => m.id === rootId) : msgs.find((m) => m.is_original);
      JOIN messages m ON m.id = a.message_id WHERE m.thread_id = ${id}::uuid ORDER BY a.created_at, a.id::text`;
      JOIN messages m ON m.id = l.message_id WHERE m.thread_id = ${id}::uuid ORDER BY l.position`;
          JOIN messages m ON m.id = r.message_id JOIN users u ON u.id = r.user_id WHERE m.thread_id = ${id}::uuid`
    const original = msgs.find((m) => m.is_original);
    if (!original) return null;
    let replyRows = rootId ? msgs.filter((m) => m.id !== rootId) : msgs.filter((m) => !m.is_original);
    if (rootId && replyRows.length > panelCap) replyRows = replyRows.slice(0, panelCap);
    // 8072: one door call for the participant strip.
    const participantPresence = await this.presenceMap(people.map((p) => p.id));
    // 8077: the caller's own draft for the composer restore; none while the door is off (the composer hides then anyway).
    const draftRows = (await this.draftsOpen())
      ? await this.db.tx.$queryRaw<{ body: string; attachment_ids: string[]; updated_at: Date }[]>`
          SELECT body, attachment_ids, updated_at FROM message_drafts WHERE thread_id = ${id}::uuid AND user_id = ${auth.user.id}::uuid`
      : [];
    return {
      id: head.id,
      kind: head.kind,
      archived: head.archived,
      is_external: head.is_external === true,
      muted: head.muted,
      notify: head.notify,
      subject: head.subject,
      participants: people.map((p) => withPresence(ref(p.id, p.display_name, p.emp), participantPresence)),
      original: item(original),
      replies: replyRows.map(item),
      last_read_at: head.last_read_at,
      pinned_ids: msgs.filter((m) => m.pinned === true && m.deleted_at === null).sort((a, b) => (b.pinned_at?.getTime() ?? 0) - (a.pinned_at?.getTime() ?? 0)).map((m) => m.id),
      following: head.following,
      parent_channel_id: head.parent_channel_id,
      root_message_id: head.root_message_id,
      my_draft: draftRows[0] ?? null,
    };
  }

  async get(auth: AuthContext, id: string): Promise<MessageThreadDto> {
    const t = await this.thread(auth, id);
    if (!t) throw problems.notFound();
    // Opening the thread marks it read, but only while open messaging is on: with the module off a read is
    // read-only (0011 semantics) and the explicit POST .../read is what moves the stamp.
    const open = await this.db.tx.$queryRaw<{ open: boolean }[]>`SELECT public.messaging_open() AS open`;
    if (open[0]?.open === true) {
      try {
        await this.db.tx.$executeRaw`SELECT msg_mark_read(${id}::uuid)`;
      } catch (e) {
        throw mapDbError(e) ?? e;
      }
    }
    return t;
  }

  async start(auth: AuthContext, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(startSchema, raw);
    const mentions = await resolveMentions(this.db.tx, b.body, b.mention_user_ids);
    // msg_start refuses with insufficient_privilege (403 action_forbidden) when the person is not one of my contacts.
    try {
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT msg_start(${b.to_user_id}::uuid, ${b.subject}::text, ${b.body}::text, ${mentions}::uuid[], ${b.attachment_ids ?? null}::uuid[], ${b.links ? JSON.stringify(b.links) : null}::jsonb)::text AS id`);
      this.triggerLinkPreviews(b.body, auth);
      return this.get(auth, rows[0]!.id);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async reply(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(replySchema, raw);
    if (!(await this.thread(auth, id))) throw problems.notFound();
    const mentions = await resolveMentions(this.db.tx, b.body, b.mention_user_ids);
    try {
      await this.db.tx.$executeRaw(
        Prisma.sql`SELECT msg_reply(${id}::uuid, ${b.body}::text, ${mentions}::uuid[], ${b.attachment_ids ?? null}::uuid[], ${b.links ? JSON.stringify(b.links) : null}::jsonb)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
    this.triggerLinkPreviews(b.body, auth);
    return this.get(auth, id);
  }

  // ---------------------------------------------------------------- M1 (8056): open messaging

  /** M2 (2110): start a channel. Doors enforce the module switch, the member cap and membership rules. */
  async startChannel(auth: AuthContext, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(channelStartSchema, raw);
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT msg_start_channel(${b.member_ids}::uuid[], ${b.subject}::text, ${b.body}::text, ${b.attachment_ids ?? null}::uuid[], ${b.links ? JSON.stringify(b.links) : null}::jsonb, ${b.external === true}::boolean)::text AS id`);
      this.triggerLinkPreviews(b.body, auth);
      return this.get(auth, rows[0]!.id);

  /** M2 (2110): add one member to a channel I administer. */
  async channelAdd(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(memberSchema, raw);
    if (!(await this.thread(auth, id))) throw problems.notFound();
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_channel_add(${id}::uuid, ${b.user_id}::uuid)`);
      return this.get(auth, id);

  /** M2 (2110): remove one member (not the creator). */
  async channelRemove(auth: AuthContext, id: string, userId: string): Promise<MessageThreadDto> {
    if (!uuidSchema.safeParse(userId).success) throw problems.badRequest('The member id is not valid.');
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_channel_remove(${id}::uuid, ${userId}::uuid)`);

  /** M2 (2110): leave a channel myself. */
  async leave(auth: AuthContext, id: string): Promise<void> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_leave_thread(${id}::uuid)`);

  /** M2 (2110): rename a channel I administer. */
  async rename(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(renameSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_channel_rename(${id}::uuid, ${b.subject}::text)`);

  /** M2 (2110): archive or restore a channel I administer. */
  async archive(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(archiveSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_channel_archive(${id}::uuid, ${b.archived})`);

  /** M2 (2110): my per-thread preference (mute). */
  async setPrefs(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(prefsSchema, raw);
        Prisma.sql`SELECT msg_set_thread_pref(${id}::uuid, ${b.muted}, ${b.muted_until ?? null}::timestamptz)`);

  /** M2 (2110): the channel feature switches (any signed-in user reads them; only admins write). */
  async channelFeatures(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT public.channels_features() AS f`;
    return rows[0]?.f ?? { enabled: false };

  private async showReadState(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ f: { show_read_state?: boolean } }[]>`SELECT messaging_features() AS f`;
    return rows[0]?.f.show_read_state !== false;

  /** GET /messages/features: the switch and the windows, for every signed-in user (the web adapts the composer). */
  async features(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT messaging_features_state() AS r`;
    return rows[0]!.r;

  /** POST /messages/uploads: one file for a later message (scan pipeline of the encrypted store). */
  async upload(auth: AuthContext, file: { buffer: Buffer; originalname: string } | undefined): Promise<MessageAttachmentDto> {
    if (!file) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the file as the multipart field "file".' }]);
    const voice = sniffVoice(file.buffer);
    const sn = voice ? { ok: true as const, ext: voice.ext, mime: voice.mime } : sniffMessageFile(file.buffer, file.originalname);
    if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: sn.reason } });
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const key = newObjectKey('docs');
    // P-L11: the caller's own unsent uploads older than a day go first, bytes included, so the pending quota frees up
    const stale = (await this.db.tx.$queryRaw<{ k: string[] }[]>`SELECT msg_pending_purge() AS k`)[0]?.k ?? [];
    for (const k of stale) await this.storage.store.remove(k).catch(() => undefined);
    await this.storage.store.put(key, file.buffer);
        Prisma.sql`SELECT msg_attachment_register(${JSON.stringify({
          original_name: file.originalname, ext: sn.ext, mime_type: sn.mime, size_bytes: file.buffer.length, sha256, storage_key: key,
        })}::jsonb)::text AS id`);
      return { id: rows[0]!.id, original_name: file.originalname, ext: sn.ext, mime_type: sn.mime, size_bytes: file.buffer.length };
      await this.storage.store.remove(key).catch(() => undefined);

  /** GET /messages/attachments/:id/download: participant only, audited, quarantine enforced by the store. */
  async attachmentDownload(auth: AuthContext, id: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    let meta: { storage_key: string; original_name: string; mime_type: string };
      const rows = await this.db.tx.$queryRaw<{ r: { storage_key: string; original_name: string; mime_type: string } }[]>(
        Prisma.sql`SELECT msg_attachment_open(${id}::uuid) AS r`);
      meta = rows[0]!.r;
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    const stream = await this.storage.store.get(meta.storage_key);
    return {
      file: new StreamableFile(stream, { type: meta.mime_type, disposition: attachmentHeader(meta.original_name) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };

  async edit(auth: AuthContext, id: string, raw: unknown): Promise<void> {
    const b = parse(editSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_edit(${id}::uuid, ${b.body}::text)`);

  async remove(auth: AuthContext, id: string): Promise<void> {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_delete(${id}::uuid)`);

  // ---------------------------------------------------------------- External channels (8078)

  /** The external-channels switch and its limits, for the creation toggle and the members tab (8078; 403-free). */
  async externalFeatures(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_external_channels() AS f`;
      return rows[0]!.f;

  /** Settings > Connect > External channels (8078): the whole shape with version, for admins. */
  async externalSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT connect_external_channels_state() AS r`;
      return rows[0]!.r;

  async setExternalSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(featuresBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT admin_set_connect_external_channels(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** The channel's guests and invites (the members tab of an external channel; 8078). */
  async externalGuests(auth: AuthContext, id: string): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT msg_external_guests(${id}::uuid) AS r`);

  /** Invite a guest by email: the API makes the token, mails it (sensitive, never logged) and stores only its sha256
   * (the 090 convention); the door checks the switch, the channel, the right and the cap, and audits. */
  async inviteExternal(auth: AuthContext, id: string, raw: unknown): Promise<{ id: string }> {
    const b = parse(externalInviteSchema, raw);
    const t = await this.thread(auth, id);
    if (!t) throw problems.notFound();
    const token = randomBytes(32).toString('base64url');
    const hash = createHash('sha256').update(token).digest('hex');
    let inviteId: string;
        Prisma.sql`SELECT msg_external_invite(${id}::uuid, ${b.email}::text, ${hash}::text)::text AS id`);
      inviteId = rows[0]!.id;
    await this.mail.sendToAddress(b.email, EXTERNAL_MAIL.invite(t.subject, token));
    return { id: inviteId };

  async revokeExternalInvite(auth: AuthContext, inviteId: string): Promise<{ ok: true }> {
    if (!uuidSchema.safeParse(inviteId).success) throw problems.notFound();
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_external_revoke(${inviteId}::uuid)`);
    return { ok: true };

  async removeExternalGuest(auth: AuthContext, id: string, userId: string): Promise<{ ok: true }> {
    if (!uuidSchema.safeParse(userId).success) throw problems.notFound();
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_external_remove(${id}::uuid, ${userId}::uuid)`);

  /** The public accept door (8078): the link's token is the authority, like 090's invitation accept; every failure of a
   * bad or used token answers the same way. No session exists yet, so the door runs without a request transaction. */
  async acceptExternal(raw: unknown): Promise<{ created: true; channel_id: string | null }> {
    const b = parse(externalAcceptSchema, raw);
    const errors = passwordPolicyErrors(b.password, {}, '/password');
    if (errors.length > 0) throw new ProblemException(422, 'weak_password', { detail: 'The password does not meet the policy.', errors });
    const hash = createHash('sha256').update(b.token).digest('hex');
    const pwHash = await this.passwords.hash(b.password);
    // 9998: msg_external_accept is a signed door; sign an anonymous api context (the link token is the authority inside).
    const rows = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ip: null, userAgent: null, requestId: null, via: 'api', userId: null });
      return tx.$queryRaw<{ status: string; user: string | null; channel: string | null }[]>(
        Prisma.sql`SELECT r_status AS status, r_user::text AS "user", r_channel::text AS channel FROM msg_external_accept(${hash}::text, ${b.display_name}::text, ${pwHash}::text)`);
    });
    const row = rows[0];
    if (!row || row.status === 'invalid' || row.status === 'off') {
      throw new ProblemException(400, 'validation_failed', { detail: 'This invitation link is invalid or has already been used.' });
    if (row.status === 'conflict') throw new ProblemException(409, 'conflict', { detail: 'This email address already has an account.' });
    if (row.status === 'full') throw new ProblemException(422, 'validation_failed', { detail: 'This channel is at its guest limit.' });
    return { created: true, channel_id: row.channel };

  /** The mail gateway posts a guest's email reply here (8078): the per-channel token names the channel, the sender must
   * be one of its guests; the door decides everything and answers refused/posted without leaking which check failed. */
  async receiveExternal(raw: unknown): Promise<unknown> {
    const b = parse(externalReceiveSchema, raw);
      return tx.$queryRaw<{ r: unknown }[]>(
        Prisma.sql`SELECT msg_external_receive(${b.token}::text, ${b.from}::text, ${b.subject ?? null}::text, ${b.body ?? null}::text) AS r`);

  // ---------------------------------------------------------------- Reactions (8067)

  private async pinsOpen(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT connect_pins_open() AS ok`;
    return rows[0]?.ok === true;

  private async draftsOpen(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT connect_drafts_open() AS ok`;

  /** The drafts switch, the character cap and the save debounce, for the composer (8077; 403-free). */
  async draftsFeatures(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_drafts() AS f`;

  /** Settings > Connect > Drafts (8077): the whole shape with version, for admins. */
  async draftsSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT connect_drafts_state() AS r`;

  async setDraftsSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
        Prisma.sql`SELECT admin_set_connect_drafts(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** 8077: save the caller's draft of a thread; an empty body clears it. Returns the thread (the list mark and the
   * composer's restore read the same payload). */
  async putDraft(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(draftPutSchema, raw);
        Prisma.sql`SELECT msg_draft_put(${id}::uuid, ${b.body}::text, ${b.attachment_ids ?? null}::uuid[])`);
    return this.get(auth, id);
  }

  /** 8074: preview cards for the messages a payload shows, batched 50 a call (the door's cap). Empty while off. */
  private async linkPreviewsMap(mids: readonly string[], auth: AuthContext): Promise<Record<string, unknown[]>> {
    const out: Record<string, unknown[]> = {};
    for (let i = 0; i < mids.length; i += 50) {
      const chunk = mids.slice(i, i + 50);
      if (!chunk.length) break;
      try {
        const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown[]> | null }[]>(Prisma.sql`SELECT msg_link_previews_of(${chunk}::uuid[]) AS r`);
        Object.assign(out, rows[0]?.r ?? {});
      } catch (e) {
        throw mapDbError(e) ?? e;
      }
    }
    for (const k of Object.keys(out)) out[k] = (out[k] ?? []).map((c) => ({ source: 'web', internal_kind: null, no_access: false, ...(c as Record<string, unknown>) }));
    await this.resolveInternalPreviews(out, auth);
    return out;
  }

  /** 8074, design item 4: a link into the PMIS itself resolves from the app's own data, never fetched, with the
   * reader's View checked at render: no View, a generic 'no access' card, never a leak. An own-host link of a shape
   * with no card renders as a plain link (state refused). */
  private async resolveInternalPreviews(out: Record<string, unknown[]>, auth: AuthContext): Promise<void> {
    const base = this.config?.appBaseUrl;
    if (!base) return;
    let own: URL;
    try { own = new URL(base); } catch { return; }
    const host = own.hostname.toLowerCase();
    const basePath = own.pathname === '/' ? '' : own.pathname.replace(/([^/])\/+$/, '$1');
    type Slot = { msgId: string; idx: number; url: string; urlHash: string; path: string; kind: 'thread' | 'register-record' | 'dashboard' | 'shared-dashboard' | null; refId: string | null; regKey: string | null };
    const slots: Slot[] = [];
    for (const [msgId, cards] of Object.entries(out)) {
      (cards as { url: string; url_hash: string }[]).forEach((c, idx) => {
        try {
          const u = new URL(c.url);
          if (u.hostname.toLowerCase() === host && (basePath === '' || u.pathname === basePath || u.pathname.startsWith(basePath + '/')))
            slots.push({ msgId, idx, url: c.url, urlHash: c.url_hash, path: u.pathname.slice(basePath.length), kind: null, refId: null, regKey: null });
        } catch { /* an unparseable URL keeps its web card */ }
      });
    if (!slots.length) return;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const threadIds = new Set<string>();
    const recordRefs = new Map<string, string>(); // record id -> register key
    for (const sl of slots) {
      const chatId = sl.path.match(/^\/connect\/chat\/([0-9a-f-]{36})$/i)?.[1];
      if (chatId && uuid.test(chatId)) { sl.kind = 'thread'; sl.refId = chatId.toLowerCase(); threadIds.add(sl.refId); continue; }
      const rec = sl.path.match(/^\/registers\/([^/]+)\/records\/([0-9a-f-]{36})$/i);
      const recId = rec?.[2];
      if (rec?.[1] && recId && uuid.test(recId)) { sl.kind = 'register-record'; sl.refId = recId.toLowerCase(); sl.regKey = decodeURIComponent(rec[1]); recordRefs.set(sl.refId, sl.regKey); continue; }
      if (/^\/dashboard\/shared\/[\w-]{20,64}$/.test(sl.path)) { sl.kind = 'shared-dashboard'; continue; }
      if (sl.path === '/dashboard' || sl.path === '/dashboard/') { sl.kind = 'dashboard'; continue; }
    // Threads: the participant list is the View.
    const tIds = [...threadIds];
    const tRows = tIds.length ? await this.db.tx.$queryRaw<{ id: string; subject: string }[]>(Prisma.sql`
      SELECT t.id::text AS id, t.subject FROM message_threads t
      WHERE t.id = ANY(${tIds}::uuid[]) AND EXISTS (SELECT 1 FROM message_participants p WHERE p.thread_id = t.id AND p.user_id = ${auth.user.id}::uuid)`) : [];
    const tSubject = new Map(tRows.map((r) => [r.id, r.subject]));
    const tNameRows = tRows.length ? await this.db.tx.$queryRaw<{ id: string; names: string[] }[]>(Prisma.sql`
      SELECT p.thread_id::text AS id, array_agg(u.display_name ORDER BY u.display_name) AS names
      FROM message_participants p JOIN users u ON u.id = p.user_id
      WHERE p.thread_id = ANY(${tRows.map((r) => r.id)}::uuid[]) GROUP BY p.thread_id`) : [];
    const tNames = new Map(tNameRows.map((r) => [r.id, r.names]));
    // Register records: the register grid's own rule - the module's view grant, then region visibility.
    const recIds = [...recordRefs.keys()];
    const recRows = recIds.length ? await this.db.tx.$queryRaw<{ id: string; register_key: string; state: string; region_id: number | null; is_global: boolean }[]>(Prisma.sql`
      SELECT r.id::text AS id, r.register_key, r.state::text AS state, r.region_id, r.is_global
      FROM register_records r WHERE r.id = ANY(${recIds}::uuid[]) AND r.is_current`) : [];
    const recById = new Map(recRows.map((r) => [r.id, r]));
    const defKeys = [...new Set(recRows.map((r) => r.register_key).concat([...recordRefs.values()]))];
    const defRows = defKeys.length ? await this.db.tx.$queryRaw<{ register_key: string; name_en: string; module_key: string }[]>(Prisma.sql`
      SELECT register_key, name_en, module_key FROM register_definitions WHERE register_key = ANY(${defKeys}::text[]) AND is_active AND enabled`) : [];
    const defs = new Map(defRows.map((d) => [d.register_key, d]));
    const grantCache = new Map<string, { ok: boolean; regs: number[] | null }>();
    const grantOf = async (module: string): Promise<{ ok: boolean; regs: number[] | null }> => {
      if (!grantCache.has(module)) grantCache.set(module, { ok: await this.access.hasGrant(auth, module, 'view'), regs: await this.access.regions(module, 'view') });
      return grantCache.get(module)!;
    };
    const recCard = new Map<string, { title: string; state: string } | null>();
    for (const [rid, key] of recordRefs) {
      const r = recById.get(rid);
      const def = defs.get(r?.register_key ?? key);
      if (!r || !def) { recCard.set(rid, null); continue; }
      const g = await grantOf(def.module_key);
      const regionOk = g.regs === null || r.is_global || (r.region_id !== null && g.regs.includes(r.region_id));
      recCard.set(rid, g.ok && regionOk ? { title: def.name_en, state: r.state } : null);
      const cards = out[sl.msgId] as Record<string, unknown>[];
      if (!cards || !cards[sl.idx]) continue;
      const base_card: Record<string, unknown> = { url: sl.url, url_hash: sl.urlHash, title: null, description: null, image_url: null, site_name: null, fetched_at: null, source: 'internal', internal_kind: sl.kind, no_access: false };
      if (sl.kind === null) { cards[sl.idx] = { ...base_card, state: 'refused' }; continue; }
      if (sl.kind === 'thread') {
        const subject = sl.refId ? tSubject.get(sl.refId) : undefined;
        if (subject === undefined) { cards[sl.idx] = { ...base_card, state: 'ready', no_access: true }; continue; }
        const names = (tNames.get(sl.refId!) ?? []).slice(0, 4).join(', ');
        cards[sl.idx] = { ...base_card, state: 'ready', title: subject, description: names || null };
        continue;
      if (sl.kind === 'register-record') {
        const info = sl.refId ? recCard.get(sl.refId) : null;
        if (!info) { cards[sl.idx] = { ...base_card, state: 'ready', no_access: true }; continue; }
        cards[sl.idx] = { ...base_card, state: 'ready', title: info.title, description: info.state };
      cards[sl.idx] = { ...base_card, state: 'ready' }; // dashboard / shared-dashboard: the name is localized on the card

  /** 8074: the fetch worker trigger. After a send, the body's URLs that need a fetch are fetched one at a time and
   * stored through the door; never on a reader's path, never awaited by the sender, never throwing out. */
  private triggerLinkPreviews(body: string | null | undefined, auth: AuthContext): void {
    if (!body) return;
    const urls = extractUrls(body);
    if (!urls.length) return;
    void this.runLinkPreviewFetches(urls, auth.user.id).catch(() => undefined);

  private async runLinkPreviewFetches(urls: string[], userId: string): Promise<void> {
    try {
      // A background job context in the sender's name (the integrity-job pattern): the doors need the verified actor.
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, { ...jobContext('link_preview_fetch'), userId });
        const fRows = await tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_link_previews() AS f`;
        const f = fRows[0]?.f;
        if (!f || f.enabled !== true) return;
        const cap = typeof f.max_previews_per_message === 'number' ? (f.max_previews_per_message as number) : 3;
        const ttl = typeof f.cache_ttl_hours === 'number' ? (f.cache_ttl_hours as number) : 24;
        const timeoutMs = typeof f.fetch_timeout_ms === 'number' ? (f.fetch_timeout_ms as number) : 3000;
        const allowedSchemes = Array.isArray(f.allowed_schemes) ? (f.allowed_schemes as string[]) : ['https'];
        const ownHost = this.config?.appBaseUrl ? new URL(this.config.appBaseUrl).hostname.toLowerCase() : '';
        const staleRows = await tx.$queryRaw<{ r: { url: string; url_hash: string }[] | null }[]>(
          Prisma.sql`SELECT msg_link_previews_stale(${urls.slice(0, cap)}::text[], ${ttl}::int) AS r`);
        // Links into the PMIS itself resolve from the app's own data at read (design item 4); they are never fetched.
        const toFetch = (staleRows[0]?.r ?? []).filter((row) => {
          try { return !ownHost || new URL(row.url).hostname.toLowerCase() !== ownHost; } catch { return false; }
        });
        for (const row of toFetch) {
          const outcome = await fetchPreview(row.url, { timeoutMs, allowedSchemes, ownHosts: ownHost ? [ownHost] : [] });
          await tx.$executeRaw(
            Prisma.sql`SELECT msg_link_preview_store(${row.url_hash}::text, ${row.url}::text, ${outcome.state}::text, ${outcome.title ?? null}::text, ${outcome.description ?? null}::text, ${outcome.image_url ?? null}::text, ${outcome.site_name ?? null}::text)`);
        }
    } catch {
      // the worker is silent: a failed preview never fails a send, and the cache row (or its absence) says the state

  /** 8074: the sender removes a card on their message for everyone, or brings it back (the Undo). */
  async hideLinkPreview(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(hidePreviewSchema, raw);
    const tid = await this.threadIdOfMessage(id);
    if (!tid || !(await this.thread(auth, tid))) throw problems.notFound();
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_link_preview_hide(${id}::uuid, ${b.url_hash}::text, ${b.hidden}::boolean)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    return this.get(auth, tid);

  /** The link-previews switch, the caps and the lists, for the composer and the cards (8074; 403-free). */
  async linkPreviewFeatures(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_link_previews() AS f`;
      return rows[0]!.f;

  /** Settings > Connect > Link previews (8074): the whole shape with version, for admins. */
  async linkPreviewsSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT connect_link_previews_state() AS r`;
      return rows[0]!.r;

  async setLinkPreviewsSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(featuresBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT admin_set_connect_link_previews(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** 8072: presence snapshots for the users a payload shows, one door call per request. Empty while the door is off. */
  private async presenceMap(ids: readonly (string | null | undefined)[]): Promise<PresenceRow> {
    const uniq = [...new Set(ids.filter((x): x is string => typeof x === 'string' && uuidSchema.safeParse(x).success))].slice(0, 200);
    if (!uniq.length) return {};
    const rows = await this.db.tx.$queryRaw<{ r: PresenceRow | null }[]>(Prisma.sql`SELECT presence_of(${uniq}::uuid[]) AS r`);
    return rows[0]?.r ?? {};

  /** The reactions switch and emoji set, for the composer (403-free: any signed-in user reads the closed shape). */
  async reactionFeatures(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT messaging_reactions() AS f`;

  private async reactionsOpen(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ open: boolean }[]>`SELECT messaging_reactions_open() AS open`;
    return rows[0]?.open === true;

  /** React to a message (the door enforces the switch, membership, the archived rule, the emoji set and the cap). */
  async react(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(reactSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_react(${id}::uuid, ${b.emoji}::text)`);

  /** Remove my reaction (always allowed for a participant, idempotent). */
  async unreact(auth: AuthContext, id: string): Promise<MessageThreadDto> {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_unreact(${id}::uuid)`);

  private async threadIdOfMessage(id: string): Promise<string | null> {
    const rows = await this.db.tx.$queryRaw<{ tid: string }[]>`SELECT thread_id::text AS tid FROM messages WHERE id = ${id}::uuid`;
    return rows[0]?.tid ?? null;

  /** Settings > Connect > Reactions (8067): the whole reactions shape with version, for admins. */
  async reactionsSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT messaging_reactions_state() AS r`;

  async setReactionsSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
        Prisma.sql`SELECT admin_set_messaging_reactions(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** Connect chat search (8068): the features read for the web boxes. */
  async searchFeatures(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_search() AS f`;

  /** The pins switch and caps, for the composer and thread header (403-free: any signed-in user reads the closed shape). */
  async pinsFeatures(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_pins() AS f`;

  /** Settings > Connect > Search (8068): the whole search shape with version, for admins. */
  async connectSearchSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT connect_search_state() AS r`;

  async setConnectSearchSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
        Prisma.sql`SELECT admin_set_connect_search(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** Settings > Connect > Pins (8069): the whole pins shape with version, for admins. */
  async pinsSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT connect_pins_state() AS r`;

  async setPinsSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
        Prisma.sql`SELECT admin_set_connect_pins(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** Pin or unpin a message in its thread (8069). The door enforces the switch, participation, the channel-pinners rule and the caps. */
  async pinMessage(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(pinSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_pin(${id}::uuid, ${b.on}::boolean)`);

  /** Pin or unpin a thread in my own list (8069): a private pref, capped per person. */
  async threadPin(auth: AuthContext, id: string, raw: unknown): Promise<void> {
    if (!(await this.thread(auth, id))) throw problems.notFound();
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_thread_pin(${id}::uuid, ${b.on}::boolean)`);

  // ---------------------------------------------------------------- Channel threads (8071)

  private async channelThreadsOpen(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT connect_channel_threads_open() AS ok`;
    return rows[0]?.ok === true;

  /** The channel-threads switch, the auto-follow switches and the panel cap (403-free: any signed-in user reads the closed shape). */
  async channelThreadsFeatures(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_channel_threads() AS f`;

  /** Settings > Connect > Channel threads (8071): the whole shape with version, for admins. */
  async channelThreadsSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT connect_channel_threads_state() AS r`;

  async setChannelThreadsSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
        Prisma.sql`SELECT admin_set_connect_channel_threads(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** The presence switch, the thresholds and the visibility defaults (8072; 403-free: any signed-in user reads the closed shape). */
  async connectPresenceFeatures(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT connect_presence() AS f`;

  /** Settings > Connect > Presence (8072): the whole shape with version, for admins. */
  async connectPresenceSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT connect_presence_state() AS r`;

  async setConnectPresenceSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
        Prisma.sql`SELECT admin_set_connect_presence(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** A channel's thread roots (8071): the door enforces the switch, membership, the filter and the cursor; archived channels read. */
  async channelThreads(auth: AuthContext, channelId: string, q: Query): Promise<{ items: ChannelThreadRootDto[]; next_cursor: string | null }> {
    if (!uuidSchema.safeParse(channelId).success) throw problems.notFound();
    const filter = oneParam(q, 'filter') ?? 'all';
    const cursor = oneParam(q, 'cursor') ?? null;
      const rows = await this.db.tx.$queryRaw<{ thread_id: string; root_message_id: string; subject: string; reply_count: bigint; last_reply_at: Date; started_by: string; following: boolean; next_cursor: string | null }[]>(
        Prisma.sql`SELECT * FROM msg_thread_roots(${channelId}::uuid, ${filter}::text, ${cursor}::text)`);
      const starters = rows.length ? await this.db.tx.$queryRaw<{ id: string; display_name: string; emp: string | null }[]>(
        Prisma.sql`SELECT u.id::text AS id, u.display_name, trim(u.employee_id) AS emp FROM users u WHERE u.id = ANY (${rows.map((r) => r.started_by)}::uuid[])`) : [];
      const byId = new Map<string, (typeof starters)[number]>(starters.map((x) => [x.id, x]));
      return {
        items: rows.map((r) => ({
          thread_id: r.thread_id,
          root_message_id: r.root_message_id,
          subject: r.subject,
          reply_count: Number(r.reply_count),
          last_reply_at: r.last_reply_at,
          started_by: ref(r.started_by, byId.get(r.started_by)?.display_name ?? '', byId.get(r.started_by)?.emp ?? null),
          following: r.following,
        })),
        next_cursor: rows.find((r) => r.next_cursor !== null)?.next_cursor ?? null,
      };

  /** Start (or open) the thread of a channel flow message and optionally land the first reply (8071). */
  async startChannelThread(auth: AuthContext, rootId: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(channelThreadStartSchema, raw);
    const mentions = await resolveMentions(this.db.tx, b.body ?? '', b.mention_user_ids);
    if (!(await this.threadIdOfMessage(rootId))) throw problems.notFound();
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT msg_channel_thread_start(${rootId}::uuid, ${b.body ?? null}::text, ${mentions}::uuid[], ${b.attachment_ids ?? null}::uuid[], ${b.links ? JSON.stringify(b.links) : null}::jsonb)::text AS id`);
      if (b.body) this.triggerLinkPreviews(b.body, auth);
      return this.get(auth, rows[0]!.id);

  /** Follow or unfollow a channel thread by hand (8071). The door enforces the switch and channel membership. */
  async followThread(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(followSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_thread_follow(${id}::uuid, ${b.on}::boolean)`);
    return this.get(auth, id);

  /**
   * Chat search (8068): the door enforces the switch, participation, the filter keys and the keyset cursor. The highlight ranges
   * are folded exactly like the query (search-text.ts, the 0099 folding), so the marked ranges are offsets into the raw body; a
   * fuzzy hit can carry no ranges (the text only nearly matches) and the page is marked fuzzy instead.
   */
  async searchMessages(auth: AuthContext, q: Query): Promise<Record<string, unknown>> {
    const known = ['q', 'limit', 'cursor', 'thread_id', 'from_user_id', 'date_from', 'date_to', 'has'];
    for (const k of Object.keys(q)) {
      if (!known.includes(k)) throw problems.validation([{ path: `/${k}`, code: 'unknown', message: `${k} is not a search parameter.` }]);
    const text = oneParam(q, 'q') ?? '';
    const limitRaw = oneParam(q, 'limit');
    const limit = limitRaw === undefined ? null : parseLimit(limitRaw);
    const parts = decodeCursor(oneParam(q, 'cursor'), 2);
    let doorCursor: string | null = null;
    if (parts) {
      if (!TS_TEXT_RE.test(parts[0]!) || !uuidSchema.safeParse(parts[1]).success) throw problems.badRequest('The cursor is not valid.');
      doorCursor = `${parts[0]}|${parts[1]}`;
    const filters: Record<string, string> = {};
    for (const k of ['thread_id', 'from_user_id', 'date_from', 'date_to', 'has'] as const) {
      const v = oneParam(q, k);
      if (v !== undefined) filters[k] = v;
      const rows = await this.db.tx.$queryRaw<{ r: { hits: SearchHitRow[]; next_cursor: string | null; fuzzy: boolean } }[]>(
        Prisma.sql`SELECT msg_search_json(${text}::text, ${JSON.stringify(filters)}::jsonb, ${doorCursor}::text, ${limit}::int) AS r`);
      const r = rows[0]!.r;
      const hits = (r.hits ?? []).map((h) => ({ ...h, ranges: matchRanges(h.body, text) }));
      let next: string | null = null;
      if (r.next_cursor) {
        const sep = r.next_cursor.lastIndexOf('|');
        next = encodeCursor([r.next_cursor.slice(0, sep), r.next_cursor.slice(sep + 1)]);
      return { hits, next_cursor: next, fuzzy: r.fuzzy === true };

  async forward(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(forwardSchema, raw);
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>`SELECT msg_forward(${id}::uuid, ${b.to_user_id}::uuid)::text AS id`;

  async markMessageRead(auth: AuthContext, id: string): Promise<void> {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_mark_message_read(${id}::uuid)`);

  /** GET /messages/search?q=: comms search over the messages of my threads (RLS keeps it to them). */
  // The settings screens are admin-only (the mail-kinds screen of Q441 sets the pattern).
  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin opens the messaging settings.' });

  /** Settings > Messaging (8056). */
  async settingsState(): Promise<Record<string, unknown>> {
    await this.requireSystemAdmin();
    return this.featureState();

  /** Settings > Connect > Channels (2110): the whole channels shape with version, for admins. */
  async channelsSettingsState(): Promise<Record<string, unknown>> {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT channels_features_state() AS r`;

  async setChannelsSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
        Prisma.sql`SELECT admin_set_channels_features(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  // ---------------------------------------------------------------- M1 (8056): open messaging

  /** M2 (8057): start a channel. Doors enforce the module switch, the member cap and membership rules. */
  async startChannel(auth: AuthContext, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(channelStartSchema, raw);
        Prisma.sql`SELECT msg_start_channel(${b.member_ids}::uuid[], ${b.subject}::text, ${b.body}::text, ${b.attachment_ids ?? null}::uuid[], ${b.links ? JSON.stringify(b.links) : null}::jsonb)::text AS id`);

  /** M2 (8057): add one member to a channel I administer. */
  async channelAdd(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(memberSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_channel_add(${id}::uuid, ${b.user_id}::uuid)`);
      return this.get(auth, id);

  /** M2 (8057): remove one member (not the creator). */
  async channelRemove(auth: AuthContext, id: string, userId: string): Promise<MessageThreadDto> {
    if (!uuidSchema.safeParse(userId).success) throw problems.badRequest('The member id is not valid.');
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_channel_remove(${id}::uuid, ${userId}::uuid)`);

  /** M2 (8057): leave a channel myself. */
  async leave(auth: AuthContext, id: string): Promise<void> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_leave_thread(${id}::uuid)`);

  /** M2 (8057): rename a channel I administer. */
  async rename(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(renameSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_channel_rename(${id}::uuid, ${b.subject}::text)`);

  /** M2 (8057): archive or restore a channel I administer. */
  async archive(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(archiveSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_channel_archive(${id}::uuid, ${b.archived})`);

  /** M2 (8057): my per-thread preference (mute). */
  async setPrefs(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(prefsSchema, raw);
      await this.db.tx.$executeRaw(
        Prisma.sql`SELECT msg_set_thread_pref(${id}::uuid, ${b.muted}, ${b.muted_until ?? null}::timestamptz, ${b.notify ?? null}::text)`);

  /** M2 (8057): the channel feature switches (any signed-in user reads them; only admins write). */
  async channelFeatures(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT public.channels_features() AS f`;
    return rows[0]?.f ?? { enabled: false };

  private async showReadState(): Promise<boolean> {
    const rows = await this.db.tx.$queryRaw<{ f: { show_read_state?: boolean } }[]>`SELECT messaging_features() AS f`;
    return rows[0]?.f.show_read_state !== false;

  /** GET /messages/features: the switch and the windows, for every signed-in user (the web adapts the composer). */
  async features(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT messaging_features_state() AS r`;
    return rows[0]!.r;

  /** POST /messages/uploads: one file for a later message (scan pipeline of the encrypted store). */
  async upload(auth: AuthContext, file: { buffer: Buffer; originalname: string } | undefined): Promise<MessageAttachmentDto> {
    if (!file) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the file as the multipart field "file".' }]);
    const voice = sniffVoice(file.buffer);
    const sn = voice ? { ok: true as const, ext: voice.ext, mime: voice.mime } : sniff(file.buffer, file.originalname);
    if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: sn.reason } });
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const key = newObjectKey('docs');
    // P-L11: the caller's own unsent uploads older than a day go first, bytes included, so the pending quota frees up
    const stale = (await this.db.tx.$queryRaw<{ k: string[] }[]>`SELECT msg_pending_purge() AS k`)[0]?.k ?? [];
    for (const k of stale) await this.storage.store.remove(k).catch((err) => { console.warn('messages.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    await this.storage.store.put(key, file.buffer);
        Prisma.sql`SELECT msg_attachment_register(${JSON.stringify({
          original_name: file.originalname, ext: sn.ext, mime_type: sn.mime, size_bytes: file.buffer.length, sha256, storage_key: key,
        })}::jsonb)::text AS id`);
      return { id: rows[0]!.id, original_name: file.originalname, ext: sn.ext, mime_type: sn.mime, size_bytes: file.buffer.length };
      await this.storage.store.remove(key).catch((err) => { console.warn('messages.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });

  /** GET /messages/attachments/:id/download: participant only, audited, quarantine enforced by the store. */
  async attachmentDownload(auth: AuthContext, id: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    let meta: { storage_key: string; original_name: string; mime_type: string };
      const rows = await this.db.tx.$queryRaw<{ r: { storage_key: string; original_name: string; mime_type: string } }[]>(
        Prisma.sql`SELECT msg_attachment_open(${id}::uuid) AS r`);
      meta = rows[0]!.r;
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    const stream = await this.storage.store.get(meta.storage_key);
    return {
      file: new StreamableFile(stream, { type: meta.mime_type, disposition: attachmentHeader(meta.original_name) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },

  async edit(auth: AuthContext, id: string, raw: unknown): Promise<void> {
    const b = parse(editSchema, raw);
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_edit(${id}::uuid, ${b.body}::text)`);

  async remove(auth: AuthContext, id: string): Promise<void> {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_delete(${id}::uuid)`);



  async search(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: MessageSearchHitDto[] }> {
    const text = String(q.q ?? '').trim();
    if (text.length < 2) return { items: [] };
    const rows = await this.db.tx.$queryRaw<{ mid: string; tid: string; subject: string; snippet: string; created_at: Date; aid: string; aname: string; aemp: string | null }[]>(Prisma.sql`
      SELECT m.id::text AS mid, t.id::text AS tid, t.subject,
        ts_headline('simple', m.body, plainto_tsquery('simple', ${text}), 'MaxWords=24, MinWords=8') AS snippet,
        m.created_at, u.id::text AS aid, u.display_name AS aname, trim(u.employee_id) AS aemp
      FROM messages m JOIN message_threads t ON t.id = m.thread_id JOIN users u ON u.id = m.author_id
      WHERE m.deleted_at IS NULL
        AND (to_tsvector('simple', t.subject || ' ' || m.body) @@ plainto_tsquery('simple', ${text})
             OR m.body ILIKE ${'%' + text.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_') + '%'} ESCAPE '!'
             OR t.subject ILIKE ${'%' + text.replaceAll('!', '!!').replaceAll('%', '!%').replaceAll('_', '!_') + '%'} ESCAPE '!')
      ORDER BY m.created_at DESC LIMIT 50`);
    return { items: rows.map((r) => ({ message_id: r.mid, thread_id: r.tid, subject: r.subject, snippet: r.snippet, created_at: r.created_at, author: ref(r.aid, r.aname, r.aemp) })) };

      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT messaging_features_state() AS r`;

  async setSettings(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
        Prisma.sql`SELECT admin_set_messaging_features(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);

  /** Settings > Connect > Channels (8057): the whole channels shape with version, for admins. */


  async markRead(auth: AuthContext, id: string): Promise<void> {
    if (!(await this.thread(auth, id))) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT msg_mark_read(${id}::uuid)`;
  }

  /**
   * FT-10: upload one file for a thread (or staged, with a null thread, for the first message of a thread not yet started).
   * The bytes go through the object store, which scans with clamd before storing; the magic-bytes sniff refuses executables, scripts,
   * archives, macros and unknown types — and it knows no audio format, so a voice file cannot arrive as a generic attachment (voice
   * notes are open PR #2003). The database row is recorded only after the bytes are stored; a failed record removes the stored object.
   */
  async uploadAttachment(auth: AuthContext, threadId: string | null, file: { buffer: Buffer; originalname: string } | undefined): Promise<MessageAttachmentDto> {
    if (threadId !== null && !(await this.thread(auth, threadId))) throw problems.notFound();
    if (!file) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the file as the multipart field "file".' }]);
    if (file.buffer.length > CHAT_MAX_FILE_BYTES) {
      throw new ProblemException(413, 'file_too_large', { detail: 'A chat file may be 25 MB at most.', extra: { max_size_mb: 25 } });
    }
    const sn = sniff(file.buffer, file.originalname);
    if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: sn.reason }, errors: [{ path: '/file', code: sn.reason, message: sn.detail }] });
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const key = newObjectKey('chat');
    await this.storage.store.put(key, file.buffer);
    try {
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT msg_attach_upload(${threadId}::uuid, ${key}::text, ${cleanOriginalName(file.originalname)}::text, ${sn.mime}::text, ${sn.ext}::text, ${file.buffer.length}::int, ${sha256}::text)::text AS id`);
      return { id: rows[0]!.id, original_name: cleanOriginalName(file.originalname) || 'file', ext: sn.ext, mime_type: sn.mime, size_bytes: file.buffer.length };
    } catch (e) {
      await this.storage.store.remove(key).catch((err) => { console.warn('messages.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
      throw e;
  }

  /** FT-10: download a linked attachment of a thread the caller takes part in. A staged (unlinked) file is not downloadable. */
  async downloadAttachment(auth: AuthContext, threadId: string, attachmentId: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    if (!uuidSchema.safeParse(attachmentId).success) throw problems.notFound();
    if (!(await this.thread(auth, threadId))) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ key: string; name: string; mime: string; size: bigint }[]>(Prisma.sql`
      SELECT storage_key AS key, original_name AS name, mime_type AS mime, size_bytes AS size FROM message_attachments
      WHERE id = ${attachmentId}::uuid AND thread_id = ${threadId}::uuid AND message_id IS NOT NULL`);
    const a = rows[0];
    if (!a) throw problems.notFound('The file does not exist or is not visible to you.');
    return {
      file: new StreamableFile(await this.storage.store.get(a.key), { type: a.mime, disposition: attachmentHeader(a.name), length: Number(a.size) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };
}

  /**
   * FT-10: upload one file for a thread (or staged, with a null thread, for the first message of a thread not yet started).
   * The bytes go through the object store, which scans with clamd before storing; the magic-bytes sniff refuses executables, scripts,
   * archives, macros and unknown types — and it knows no audio format, so a voice file cannot arrive as a generic attachment (voice
   * notes are open PR #2003). The database row is recorded only after the bytes are stored; a failed record removes the stored object.
   */
  async uploadAttachment(auth: AuthContext, threadId: string | null, file: { buffer: Buffer; originalname: string } | undefined): Promise<MessageAttachmentDto> {
    if (threadId !== null && !(await this.thread(auth, threadId))) throw problems.notFound();
    if (!file) throw problems.validation([{ path: '/file', code: 'required', message: 'Send the file as the multipart field "file".' }]);
    // Settings > Messaging (messaging.features): once the switch is on, the size and the type list of the settings apply here as they do
    // for POST /messages/uploads; the 25 MB of a chat file stays the ceiling, and while the switch is off the default (25 MB, sniff) stands.
    const fx = (await this.db.tx.$queryRaw<{ f: { enabled?: boolean; max_attachment_size_mb?: number; allowed_attachment_types?: string[] } }[]>`SELECT messaging_features() AS f`)[0]?.f ?? {};
    const maxMb = fx.enabled === true && typeof fx.max_attachment_size_mb === 'number' ? Math.min(25, fx.max_attachment_size_mb) : 25;
    if (file.buffer.length > Math.min(CHAT_MAX_FILE_BYTES, maxMb * 1048576)) {
      throw new ProblemException(413, 'file_too_large', { detail: `A chat file may be ${maxMb} MB at most.`, extra: { max_size_mb: maxMb } });
    }
    const sn = sniffMessageFile(file.buffer, file.originalname);
    if (!sn.ok) throw new ProblemException(422, 'file_rejected', { detail: sn.detail, extra: { reason: sn.reason }, errors: [{ path: '/file', code: sn.reason, message: sn.detail }] });
    if (fx.enabled === true && Array.isArray(fx.allowed_attachment_types) && !fx.allowed_attachment_types.includes(sn.ext)) {
      throw new ProblemException(422, 'file_rejected', { detail: 'Files of this type are not allowed in messages.', extra: { reason: 'type_not_allowed' }, errors: [{ path: '/file', code: 'type_not_allowed', message: 'Files of this type are not allowed in messages.' }] });
    }
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const key = newObjectKey('chat');
    await this.storage.store.put(key, file.buffer);
    try {
      const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT msg_attach_upload(${threadId}::uuid, ${key}::text, ${cleanOriginalName(file.originalname)}::text, ${sn.mime}::text, ${sn.ext}::text, ${file.buffer.length}::int, ${sha256}::text)::text AS id`);
      return { id: rows[0]!.id, original_name: cleanOriginalName(file.originalname) || 'file', ext: sn.ext, mime_type: sn.mime, size_bytes: file.buffer.length };
    } catch (e) {
      await this.storage.store.remove(key).catch(() => undefined);
      throw e;
    }
  }

  /** FT-10: download a linked attachment of a thread the caller takes part in. A staged (unlinked) file is not downloadable. */
  async downloadAttachment(auth: AuthContext, threadId: string, attachmentId: string): Promise<{ file: StreamableFile; headers: Record<string, string> }> {
    if (!uuidSchema.safeParse(attachmentId).success) throw problems.notFound();
    if (!(await this.thread(auth, threadId))) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ key: string; name: string; mime: string; size: bigint }[]>(Prisma.sql`
      SELECT storage_key AS key, original_name AS name, mime_type AS mime, size_bytes AS size FROM message_attachments
      WHERE id = ${attachmentId}::uuid AND thread_id = ${threadId}::uuid AND message_id IS NOT NULL`);
    const a = rows[0];
    if (!a) throw problems.notFound('The file does not exist or is not visible to you.');
    return {
      file: new StreamableFile(await this.storage.store.get(a.key), { type: a.mime, disposition: attachmentHeader(a.name), length: Number(a.size) }),
      headers: { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' },
    };
  }

  // ---------------------------------------------------------------- MSG-1 GAP-3 (2895): propose a task from a message

  /** POST /messages/actions/{id}/task-proposals: any member proposes; never creates a task (no ad-hoc creation exists). */
  async proposeTask(auth: AuthContext, id: string, raw: unknown): Promise<MessageTaskProposalDto> {
    const b = parse(proposeTaskSchema, raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    try {
      const rows = await this.db.tx.$queryRaw<{ r: MessageTaskProposalDto }[]>(
        Prisma.sql`SELECT msg_task_propose(${id}::uuid, ${b.title ?? null}::text) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** GET /messages/threads/{id}/task-proposals: members only. */
  async taskProposals(auth: AuthContext, id: string): Promise<MessageTaskProposalDto[]> {
    if (!(await this.thread(auth, id))) throw problems.notFound();
    try {
      const rows = await this.db.tx.$queryRaw<{ r: MessageTaskProposalDto[] }[]>(
        Prisma.sql`SELECT msg_task_proposal_list(${id}::uuid) AS r`);
      return rows[0]!.r ?? [];
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** POST /messages/task-proposals/{id}/withdraw: the proposer, while pending. */
  async withdrawTaskProposal(auth: AuthContext, id: string): Promise<void> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_task_proposal_withdraw(${id}::uuid)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** POST /messages/task-proposals/{id}/link-task: a member names an existing task (the 2120 decision pattern). */
  async linkTaskProposal(auth: AuthContext, id: string, raw: unknown): Promise<void> {
    const b = parse(linkTaskSchema, raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT msg_task_proposal_link_task(${id}::uuid, ${b.task_id}::uuid)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** GET /messages/task-proposals-for-task/{task_id}: the source messages of a task, for the thread members. */
  async taskProposalSources(auth: AuthContext, taskId: string): Promise<MessageTaskProposalDto[]> {
    if (!uuidSchema.safeParse(taskId).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: MessageTaskProposalDto[] }[]>(
      Prisma.sql`SELECT msg_task_proposal_for_task(${taskId}::uuid) AS r`);
    return rows[0]!.r ?? [];
  }
}
