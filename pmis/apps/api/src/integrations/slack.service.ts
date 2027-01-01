import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { decryptSecret, encryptSecret } from '../common/totp';
import { integrationEncKeys } from '../config/enc-keys';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { checkWebhookUrl, requestPinnedHttpsBody, resolveWebhookUrl } from './pinned-https';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbCallService } from '../db/db-call.service';
import { RegistersService } from '../registers/registers.service';
import type { TaskSummaryDto } from '../documents/task-view.service';
import { TaskDetailService } from '../workflow/task-detail.service';
import { WorkflowService } from '../workflow/workflow.service';
import { loggedFallback } from '../common/logged-fallback';

const SLACK_API = 'https://slack.com/api';
const TIMEOUT_MS = 10_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const saveSchema = z.object({
  id: z.string().uuid().optional(),
  team_id: z.string().trim().min(1).max(40),
  team_name: z.string().trim().max(200).optional(),
  bot_token: z.string().trim().min(1).max(300).optional(),
  signing_secret: z.string().trim().min(1).max(300).optional(),
  default_register_key: z.string().trim().min(1).max(60).optional(),
  title_column: z.string().trim().min(1).max(80).nullable().optional(),
  body_column: z.string().trim().min(1).max(80).nullable().optional(),
  enabled: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

const deleteSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const rotateSchema = z.object({
  bot_token: z.string().trim().min(1).max(300).optional(),
  signing_secret: z.string().trim().min(1).max(300).optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
const linkUserSchema = z.object({ slack_user_id: z.string().trim().min(1).max(40), user_id: z.string().uuid() }).strict();
const postSchema = z.object({ channel: z.string().trim().min(1).max(40), text: z.string().trim().min(1).max(3000) }).strict();

interface WorkspaceRow {
  id: string; team_id: string; team_name: string; bot_token_enc: string; signing_secret_enc: string;
  default_register_key: string; title_column: string | null; body_column: string | null; enabled: boolean; created_by: string | null;
  token_verified_at: string | null; token_hint: string;
}

class SlackApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'SlackApiError';
  }
}

/** Compares the `X-Slack-Signature` header against the expected value, in constant time. Pure. */
export function verifySlackSignature(signingSecret: string, timestamp: string | undefined, signature: string | undefined, rawBody: Buffer, nowMs: number = Date.now()): boolean {
  if (!signature || !timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > 300) return false;
  const expect = Buffer.from(`v0=${createHmac('sha256', signingSecret).update(`v0:${timestamp}:`).update(rawBody).digest('hex')}`, 'utf8');
  const got = Buffer.from(signature, 'utf8');
  return expect.length === got.length && timingSafeEqual(expect, got);
}

/** True only for a Slack interaction reply URL: https://hooks.slack.com/... Pure. */
export function isSlackResponseUrl(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  return u.protocol === 'https:' && u.hostname.toLowerCase() === 'hooks.slack.com' && !u.username && !u.password;
}

/** The task id of an app task link (`/tasks/<uuid>`), or null when the URL is not one. Pure. */
export function parseTaskUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const m = /^\/tasks\/([0-9a-f-]{36})\/?$/i.exec(u.pathname);
  return m && UUID_RE.test(m[1] as string) ? (m[1] as string) : null;
}

/** The Block Kit unfurl of a task: title, facts, and the Open / Assign-to-me quick actions. Pure. */
export function buildUnfurlBlocks(task: TaskSummaryDto, appBaseUrl: string | undefined): Record<string, unknown>[] {
  const url = `${appBaseUrl ?? ''}/tasks/${task.id}`;
  const line = (label: string, value: string | null): Record<string, unknown> => ({ type: 'mrkdwn', text: `*${label}:* ${value ?? '—'}` });
  return [
    {
      type: 'section',
      text: { type: 'mrkdwn', text: `*<${url}|${task.site_code} ${task.task_code} — ${task.name_en}>*` },
      fields: [line('Stage', task.stage_code), line('State', task.state), line('Planned', task.planned_date), line('Due', task.sla?.due_date ?? null)],
    },
    {
      type: 'actions',
      elements: [
        { type: 'button', text: { type: 'plain_text', text: 'Open' }, url, action_id: 'slack_open_task' },
        { type: 'button', text: { type: 'plain_text', text: 'Assign to me' }, value: task.id, action_id: 'slack_assign_to_me' },
      ],
    },
  ];
}

/** Native Slack app (FT-18, contract 0.15.4268, migration 4268): task unfurl + create-from-message + channel posting. */
@Injectable()
export class SlackService {
  private readonly log = new Logger('Slack');

  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
    private readonly registers: RegistersService,
    private readonly detail: TaskDetailService,
    private readonly workflow: WorkflowService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private keys(): Buffer[] {
    const keys = integrationEncKeys(this.config.totpEncKey, this.config.integrationEncKey);
    if (!keys) throw problems.badRequest('The encryption key is not configured.');
    return keys;
  }

  private key(): Buffer {
    return this.keys()[0]!;
  }

  private appUrl(): string | undefined {
    return this.config.appBaseUrl;
  }

  // ------------------------------------------------------------------ admin
  /** GET /settings/integrations/slack (System Admin). Secrets are never returned. */
  async list(auth: AuthContext) {
    await this.access.requireAdmin('admin.settings', 'view');
    void auth;
    const r = await this.dbCall.rows<{ j: unknown }>(Prisma.sql`SELECT slack_workspaces_json() AS j`);
    return r[0]!.j as { items: unknown[] };
  }

  /** POST /settings/integrations/slack and PUT .../:id. Tokens are pasted from the Slack app settings and stored encrypted. */
  async save(auth: AuthContext, id: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const b = parse(saveSchema, raw);
    if (id && b.id && b.id !== id) throw problems.validation([{ path: '/id', code: 'invalid', message: 'The id in the body must match the URL.' }]);
    const wid = (id ?? b.id ?? randomUUID()) as string;
    const enc = (t: string | undefined): string | undefined => (t ? encryptSecret(this.key(), wid, Buffer.from(t, 'utf8')) : undefined);
    const r = await this.dbCall.rows<{ j: Record<string, unknown> }>(Prisma.sql`SELECT slack_workspace_save(${JSON.stringify({
      id: wid, team_id: b.team_id, team_name: b.team_name ?? undefined,
      ...(enc(b.bot_token) ? { bot_token_enc: enc(b.bot_token) } : {}),
      ...(enc(b.signing_secret) ? { signing_secret_enc: enc(b.signing_secret) } : {}),
      // the credential hint is the last 4 of the bot token only — never a secret, never returned with anything else
      ...(b.bot_token ? { token_hint: b.bot_token.slice(-4) } : {}),
      default_register_key: b.default_register_key ?? undefined,
      ...(b.title_column !== undefined ? { title_column: b.title_column } : {}),
      ...(b.body_column !== undefined ? { body_column: b.body_column } : {}),
      ...(b.enabled !== undefined ? { enabled: b.enabled } : {}),
      reason: b.reason,
    })}::jsonb) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/slack/:id/removal (System Admin, audited). */
  async remove(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const b = parse(deleteSchema, raw);
    const u = parse(uuidSchema, id);
    const r = await this.dbCall.rows<{ j: unknown }>(Prisma.sql`SELECT slack_workspace_delete(${u}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j as { items: unknown[] };
  }

  /** POST /settings/integrations/slack/:id/verification (System Admin): proves the stored bot token works at Slack (auth.test) and stamps it. A failed auth.test surfaces as SlackApiError and does NOT touch token_verified_at. */
  async verify(auth: AuthContext, id: string) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const u = parse(uuidSchema, id);
    const ws = await this.lookupById(u);
    if (!ws) throw problems.notFound('The workspace does not exist.');
    const data = await this.slackCall(ws, 'auth.test', {});
    const r = await this.dbCall.rows<{ j: Record<string, unknown> }>(Prisma.sql`SELECT slack_workspace_verify(${u}::uuid) AS j`);
    return { ...(r[0]!.j as Record<string, unknown>), verified: true, team: data.team ?? null, user: data.user ?? null };
  }

  /** POST /settings/integrations/slack/:id/rotation (System Admin, audited): verifies the NEW bot token at Slack BEFORE persisting it, so a bad token never replaces the working one. */
  async rotate(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const u = parse(uuidSchema, id);
    const b = parse(rotateSchema, raw);
    const ws = await this.lookupById(u);
    if (!ws) throw problems.notFound('The workspace does not exist.');
    let verified = false;
    if (b.bot_token) {
      // verify-before-persist: call Slack with the plaintext new token without saving anything first
      const trial: WorkspaceRow = { ...ws, bot_token_enc: encryptSecret(this.key(), ws.id, Buffer.from(b.bot_token, 'utf8')) };
      await this.slackCall(trial, 'auth.test', {});
      verified = true;
    }
    const saved = await this.save(auth, id, { team_id: ws.team_id, bot_token: b.bot_token, signing_secret: b.signing_secret, reason: b.reason });
    return { ...(saved as Record<string, unknown>), verified };
  }

  /** POST /settings/integrations/slack/:id/revocation (System Admin, audited): revokes the bot token at Slack, then ALWAYS clears it locally — the local clear is the security action and must not be skipped when Slack is unreachable. */
  async revoke(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const b = parse(deleteSchema, raw);
    const u = parse(uuidSchema, id);
    const ws = await this.lookupById(u);
    if (!ws) throw problems.notFound('The workspace does not exist.');
    let revokedAtSlack = false;
    let detail: string | undefined;
    try {
      await this.slackCall(ws, 'auth.revoke', {});
      revokedAtSlack = true;
    } catch (e) {
      detail = e instanceof SlackApiError ? e.message : 'Slack could not be reached.';
    }
    await this.dbCall.rows(Prisma.sql`SELECT slack_workspace_clear_tokens(${u}::uuid, ${b.reason}::text)`);
    return { team_id: ws.team_id, revoked_at_slack: revokedAtSlack, revoked_locally: true, enabled: false, ...(detail ? { detail } : {}) };
  }

  /** POST /settings/integrations/slack/:id/link-user (System Admin): links a Slack user to a system user. */
  async linkUser(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const u = parse(uuidSchema, id);
    const b = parse(linkUserSchema, raw);
    const ws = await this.dbCall.rows<{ j: { team_id: string } | null }>(Prisma.sql`SELECT slack_workspace_team_json(${u}::uuid) AS j`);
    const teamId = (ws[0]?.j as { team_id?: string } | null)?.team_id;
    if (!teamId) throw problems.notFound('The workspace does not exist.');
    const r = await this.dbCall.rows<{ j: unknown }>(Prisma.sql`SELECT slack_user_link_save(${teamId}::text, ${b.slack_user_id}::text, ${b.user_id}::uuid) AS j`);
    return r[0]!.j as Record<string, unknown>;
  }

  /** POST /settings/integrations/slack/:teamId/post (System Admin): posts one message to a channel with the bot token. */
  async postMessage(auth: AuthContext, teamId: string, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const b = parse(postSchema, raw);
    const ws = await this.lookup(teamId);
    if (!ws || !ws.enabled) throw problems.notFound('The workspace does not exist or is disabled.');
    await this.slackCall(ws, 'chat.postMessage', { channel: b.channel, text: b.text });
    return { team_id: teamId, channel: b.channel, posted: true };
  }

  // ------------------------------------------------------------------ Slack requests
  /**
   * POST /integrations/slack/events (public: the signing secret is the credential). Answers the URL verification during setup,
   * unfurls task links for linked users, and ignores everything else.
   */
  async handleEvent(rawBody: Buffer, signature: string | undefined, timestamp: string | undefined, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const teamId = typeof body.team_id === 'string' ? body.team_id : '';
    if (body.type === 'url_verification' && typeof body.challenge === 'string') {
      // The challenge is answered only for a registered workspace with a valid
      // signature: an unsigned or unknown-team request never gets an answer.
      const ws = teamId ? await this.lookup(teamId) : null;
      if (!ws || !verifySlackSignature(this.decrypt(ws.signing_secret_enc, ws.id), timestamp, signature, rawBody)) {
        throw new ProblemException(401, 'unauthenticated', { detail: 'The Slack signature is not valid.' });
      }
      return { challenge: body.challenge };
    }
    if (body.type !== 'event_callback' || typeof body.event !== 'object' || body.event === null) return { ok: true, ignored: true };
    const ws = await this.lookup(teamId);
    if (!ws || !ws.enabled) throw new ProblemException(401, 'unauthenticated', { detail: 'Unknown workspace.' });
    if (!verifySlackSignature(this.decrypt(ws.signing_secret_enc, ws.id), timestamp, signature, rawBody)) {
      throw new ProblemException(401, 'unauthenticated', { detail: 'The Slack signature is not valid.' });
    }
    const event = body.event as Record<string, unknown>;
    if (event.type !== 'link_shared' || !Array.isArray(event.links)) return { ok: true, ignored: true };
    const channel = typeof event.channel === 'string' ? event.channel : '';
    const ts = typeof event.message_ts === 'string' ? event.message_ts : '';
    const slackUserId = typeof event.user === 'string' ? event.user : '';
    const userId = slackUserId ? await this.linkedUser(ws.team_id, slackUserId) : null;
    if (!userId || !channel || !ts) return { ok: true, unfurled: 0 };
    const auth = { user: { id: userId } } as unknown as AuthContext;
    const unfurls: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const l of event.links as { url?: unknown }[]) {
      const taskId = typeof l.url === 'string' ? parseTaskUrl(l.url) : null;
      if (!taskId || l.url === '__proto__' || l.url === 'constructor' || l.url === 'prototype') continue;
      try {
        const task = await this.detail.get(auth, taskId);
        unfurls[l.url as string] = { blocks: buildUnfurlBlocks(task, this.appUrl()) };
      } catch {
        // a task the user may not see is simply not unfurled
      }
    }
    if (Object.keys(unfurls).length > 0) {
      await this.slackCall(ws, 'chat.unfurl', { channel, ts, unfurls });
    }
    return { ok: true, unfurled: Object.keys(unfurls).length };
  }

  /**
   * POST /integrations/slack/interactions (public: the signing secret is the credential). Handles the "Assign to me" quick action
   * and the "Create task" message shortcut. Answers are ephemeral, through the response_url.
   */
  async handleInteraction(rawBody: Buffer, signature: string | undefined, timestamp: string | undefined, form: Record<string, unknown>): Promise<{ ok: boolean }> {
    if (typeof form.payload !== 'string') throw problems.validation([{ path: '/payload', code: 'required', message: 'A Slack interaction payload.' }]);
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(form.payload) as Record<string, unknown>;
    } catch {
      throw problems.validation([{ path: '/payload', code: 'invalid', message: 'Not JSON.' }]);
    }
    const team = payload.team as { id?: unknown } | undefined;
    const teamId = typeof team?.id === 'string' ? team.id : '';
    const ws = await this.lookup(teamId);
    if (!ws || !ws.enabled) throw new ProblemException(401, 'unauthenticated', { detail: 'Unknown workspace.' });
    if (!verifySlackSignature(this.decrypt(ws.signing_secret_enc, ws.id), timestamp, signature, rawBody)) {
      throw new ProblemException(401, 'unauthenticated', { detail: 'The Slack signature is not valid.' });
    }
    const user = payload.user as { id?: unknown } | undefined;
    const slackUserId = typeof user?.id === 'string' ? user.id : '';
    const responseUrl = typeof payload.response_url === 'string' ? payload.response_url : null;
    if (payload.type === 'block_actions' && Array.isArray(payload.actions)) {
      const action = (payload.actions as { action_id?: unknown; value?: unknown }[])[0];
      if (action?.action_id === 'slack_assign_to_me' && typeof action.value === 'string') {
        await this.assignToMe(ws, slackUserId, action.value, responseUrl);
        return { ok: true };
      }
      return { ok: true };
    }
    if ((payload.type === 'message_action' || payload.type === 'shortcut') && payload.callback_id === 'slack_create_task') {
      await this.createFromMessage(ws, slackUserId, payload, responseUrl);
      return { ok: true };
    }
    if (payload.type === 'view_submission') {
      const view = (payload.view as { callback_id?: unknown; state?: { values?: Record<string, Record<string, { value?: unknown }>> } } | undefined) ?? {};
      if (view.callback_id === 'slack_create_task') {
        const values = view.state?.values ?? {};
        const title = Object.values(values).flatMap((b) => Object.values(b))
          .map((v) => (typeof v.value === 'string' ? v.value.trim() : '')).find((v) => v) ?? '';
        if (title) {
          await this.createFromMessage(ws, slackUserId, {
            message: { text: title, ts: `view:${typeof payload.view === 'object' && payload.view !== null && typeof (payload.view as { id?: unknown }).id === 'string' ? String((payload.view as { id: string }).id) : title.slice(0, 80)}` },
            channel: { id: 'modal' },
          }, responseUrl);
        }
      }
      return { ok: true };
    }
    return { ok: true };
  }

  /**
   * POST /integrations/slack/commands (public: the signing secret is the credential).
   * Slash commands for an enabled native workspace: help/status for anyone in the
   * workspace, create/assign/task only as the linked system user (never as the app).
   * Answers are ephemeral, in the slash-command response body itself.
   */
  async handleCommand(rawBody: Buffer, signature: string | undefined, timestamp: string | undefined, form: Record<string, unknown>): Promise<Record<string, unknown>> {
    const teamId = typeof form.team_id === 'string' ? form.team_id : '';
    const ws = await this.lookup(teamId);
    if (!ws || !ws.enabled) throw new ProblemException(401, 'unauthenticated', { detail: 'Unknown workspace.' });
    if (!verifySlackSignature(this.decrypt(ws.signing_secret_enc, ws.id), timestamp, signature, rawBody)) {
      throw new ProblemException(401, 'unauthenticated', { detail: 'The Slack signature is not valid.' });
    }
    const command = typeof form.command === 'string' && form.command ? form.command : '/epm';
    const text = typeof form.text === 'string' ? form.text.trim() : '';
    const [subRaw, ...rest] = text.split(/\s+/).filter(Boolean);
    const sub = (subRaw ?? 'help').toLowerCase();
    const arg = rest.join(' ').trim();
    const slackUserId = typeof form.user_id === 'string' ? form.user_id : '';
    const ephemeral = (t: string): Record<string, unknown> => ({ response_type: 'ephemeral', text: t.slice(0, 2000) });
    const help = `${command} help — this list. ${command} status — workspace status. ${command} create <title> — file a ${ws.default_register_key} record. ${command} task <task-id> — task summary. ${command} assign <task-id> — assign the task to you.`;
    if (sub === 'help') return ephemeral(help);
    if (sub === 'ping') return ephemeral('pong');
    if (sub === 'status') {
      return ephemeral(`Workspace ${ws.team_name || ws.team_id} is enabled, register ${ws.default_register_key}, token ${ws.token_verified_at ? 'verified' : 'not verified yet'}.`);
    }
    if (sub !== 'create' && sub !== 'task' && sub !== 'assign') return ephemeral(`Unknown subcommand "${sub.slice(0, 40)}". ${help}`);
    const userId = slackUserId ? await this.linkedUser(ws.team_id, slackUserId) : null;
    if (!userId) return ephemeral('Your Slack user is not linked to a workspace user yet — ask a System Admin to link it (Settings > Integrations > Slack).');
    const auth = { user: { id: userId } } as unknown as AuthContext;
    try {
      if (sub === 'create') {
        if (!arg) return ephemeral(`Usage: ${command} create <title>`);
        const channelId = typeof form.channel_id === 'string' && form.channel_id ? form.channel_id : 'command';
        const trigger = typeof form.trigger_id === 'string' && form.trigger_id ? form.trigger_id : `${channelId}:${arg.slice(0, 80)}`;
        await this.createFromMessage(ws, slackUserId, {
          message: { text: arg, ts: `cmd:${trigger}` }, channel: { id: channelId },
        }, null).catch(loggedFallback('slack:createFromMessage', undefined));
        const existing = await this.dbCall.jobRows<{ j: { record_id: string; register_key: string } | null }>('slack_events', Prisma.sql`
          SELECT slack_created_record_lookup(${ws.team_id}::text, ${channelId}::text, ${`cmd:${trigger}`}::text) AS j`);
        return ephemeral(existing[0]?.j
          ? `Filed as a ${existing[0].j.register_key} record: ${this.appUrl() ?? ''}/registers/${existing[0].j.register_key}/records/${existing[0].j.record_id}`
          : 'Could not file the record. Check the workspace register and columns in Settings.');
      }
      const taskId = parseTaskUrl(arg) ?? (UUID_RE.test(arg) ? arg : null);
      if (!taskId) return ephemeral(`Usage: ${command} ${sub} <task-id or task link>`);
      const task = await this.detail.get(auth, taskId);
      if (sub === 'assign') await this.workflow.claim(auth, taskId, undefined);
      return ephemeral(`${sub === 'assign' ? 'Assigned to you' : 'Task'}: ${task.site_code} ${task.task_code} — ${task.name_en} (${task.state}${task.sla?.due_date ? `, due ${task.sla.due_date}` : ''}).`);
    } catch (e) {
      return ephemeral(`Could not run ${command} ${sub}: ${e instanceof ProblemException ? (e.getResponse() as { detail?: string }).detail ?? e.message : 'failed'}`);
    }
  }

  // ------------------------------------------------------------------ helpers
  private async lookup(teamId: string): Promise<WorkspaceRow | null> {
    if (!teamId) return null;
    const r = await this.dbCall.jobRows<{ j: WorkspaceRow | null }>('slack_events', Prisma.sql`SELECT slack_workspace_lookup(${teamId}::text) AS j`);
    return r[0]?.j ?? null;
  }

  /** The full workspace row by id, encrypted secrets included — for the admin verify/rotate/revoke doors only. */
  private async lookupById(id: string): Promise<WorkspaceRow | null> {
    const r = await this.dbCall.rows<{ j: WorkspaceRow | null }>(Prisma.sql`SELECT slack_workspace_lookup_by_id(${id}::uuid) AS j`);
    return r[0]?.j ?? null;
  }

  private decrypt(enc: string, id: string): string {
    if (!enc) return '';
    let lastError: unknown = null;
    for (const key of this.keys()) {
      try {
        return decryptSecret(key, id, enc).toString('utf8');
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('unreadable workspace secret');
  }

  /** True when an enabled native workspace exists for the team (unified events/interactions dispatch). */
  async hasEnabledWorkspace(teamId: string): Promise<boolean> {
    if (!teamId) return false;
    const ws = await this.lookup(teamId);
    return ws !== null && ws.enabled;
  }

  /** One provider request pinned to the validated addresses (no DNS-rebinding window, no redirects). */
  private async pinnedFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}):
    Promise<{ status: number; ok: boolean; json: () => Promise<Record<string, unknown>> }> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body,
      timeoutMs: TIMEOUT_MS, maxResponseBytes: 1024 * 1024,
    });
    const text = res.body.toString('utf8');
    return {
      status: res.status, ok: res.status >= 200 && res.status < 300,
      json: async () => JSON.parse(text) as Record<string, unknown>,
    };
  }

  private async linkedUser(teamId: string, slackUserId: string): Promise<string | null> {
    const r = await this.dbCall.jobRows<{ u: string | null }>('slack_events', Prisma.sql`SELECT slack_user_link_lookup(${teamId}::text, ${slackUserId}::text) AS u`);
    return r[0]?.u ?? null;
  }

  /** One Slack Web API call with the bot token. Never logs the token; a Slack error becomes a short error. */
  private async slackCall(ws: WorkspaceRow, method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const token = this.decrypt(ws.bot_token_enc, ws.id);
    if (!token) throw new ProblemException(409, 'invalid_transition', { detail: 'The workspace has no bot token.' });
    let res: { status: number; ok: boolean; json: () => Promise<Record<string, unknown>> };
    try {
      res = await this.pinnedFetch(`${SLACK_API}/${method}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=utf-8', accept: 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (e) {
      throw new SlackApiError(e instanceof Error && e.name === 'TimeoutError' ? `Slack ${method}: the provider did not answer` : `Slack ${method}: could not reach the provider`, null);
    }
    const data = (await res.json().catch(loggedFallback('slack:responseJson', ({})))) as { ok?: unknown; error?: unknown };
    if (!res.ok || data.ok !== true) throw new SlackApiError(`Slack ${method}: ${typeof data.error === 'string' ? data.error : `HTTP ${res.status}`}`.slice(0, 200), res.status);
    return data as Record<string, unknown>;
  }

  private async replyEphemeral(responseUrl: string | null, text: string): Promise<void> {
    if (!responseUrl) return;
    // Slack answers an interaction only through hooks.slack.com; anything else is never fetched (SSRF guard, CodeQL).
    if (!isSlackResponseUrl(responseUrl)) { this.log.warn('Slack reply skipped: response_url is not a Slack reply URL'); return; }
    if (await checkWebhookUrl(responseUrl)) { this.log.warn('Slack reply skipped: response_url failed the webhook check'); return; }
    try {
      await this.pinnedFetch(responseUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ response_type: 'ephemeral', text: text.slice(0, 2000) }),
      });
    } catch {
      // an unanswered shortcut is not worth failing the action
    }
  }

  private async assignToMe(ws: WorkspaceRow, slackUserId: string, taskId: string, responseUrl: string | null): Promise<void> {
    const userId = slackUserId ? await this.linkedUser(ws.team_id, slackUserId) : null;
    if (!userId) {
      await this.replyEphemeral(responseUrl, 'Your Slack user is not linked to a workspace user yet — ask a System Admin to link it (Settings > Integrations > Slack).');
      return;
    }
    const auth = { user: { id: userId } } as unknown as AuthContext;
    try {
      const task = await this.detail.get(auth, taskId);
      await this.workflow.claim(auth, taskId, undefined);
      await this.replyEphemeral(responseUrl, `Assigned to you: ${task.site_code} ${task.task_code} — ${task.name_en}.`);
    } catch (e) {
      await this.replyEphemeral(responseUrl, `Could not assign the task: ${e instanceof ProblemException ? (e.getResponse() as { detail?: string }).detail ?? e.message : 'failed'}`.slice(0, 500));
    }
  }

  /**
   * Files a Slack message as a register record. Workflow tasks are instances of the published workflow and cannot be created ad hoc,
   * so the record is the tracked work item; it goes through the normal register write path.
   */
  private async createFromMessage(ws: WorkspaceRow, slackUserId: string, payload: Record<string, unknown>, responseUrl: string | null): Promise<void> {
    const userId = slackUserId ? await this.linkedUser(ws.team_id, slackUserId) : null;
    if (!userId) {
      await this.replyEphemeral(responseUrl, 'Your Slack user is not linked to a workspace user yet — ask a System Admin to link it (Settings > Integrations > Slack).');
      return;
    }
    if (!ws.title_column || !ws.body_column) {
      await this.replyEphemeral(responseUrl, 'This workspace has no title/body columns configured for created records (Settings > Integrations > Slack).');
      return;
    }
    const message = payload.message as { text?: unknown; ts?: unknown } | undefined;
    const channel = payload.channel as { id?: unknown } | undefined;
    const text = typeof message?.text === 'string' ? message.text.trim() : '';
    const ts = typeof message?.ts === 'string' ? message.ts : '';
    const channelId = typeof channel?.id === 'string' ? channel.id : '';
    if (!text || !ts || !channelId) {
      await this.replyEphemeral(responseUrl, 'This message has no text to file.');
      return;
    }
    const existing = await this.dbCall.jobRows<{ j: { record_id: string; register_key: string } | null }>('slack_events', Prisma.sql`
      SELECT slack_created_record_lookup(${ws.team_id}::text, ${channelId}::text, ${ts}::text) AS j`);
    if (existing[0]?.j) {
      await this.replyEphemeral(responseUrl, `This message was already filed: ${this.appUrl() ?? ''}/registers/${existing[0].j.register_key}/records/${existing[0].j.record_id}`);
      return;
    }
    const auth = { user: { id: userId } } as unknown as AuthContext;
    const firstLine = text.split('\n')[0] ?? text;
    try {
      const made = await this.registers.create(auth, ws.default_register_key, {
        data: {
          [ws.title_column]: firstLine.slice(0, 500),
          [ws.body_column]: `${text}\n\nSource: Slack message in <#${channelId}> (ts ${ts}).`.slice(0, 20000),
        },
      });
      const recordId = (made as { id?: unknown }).id;
      if (typeof recordId !== 'string') throw new Error('The register did not return the created record.');
      await this.dbCall.rows(Prisma.sql`SELECT slack_created_record_add(${ws.team_id}::text, ${channelId}::text, ${ts}::text,
        ${ws.default_register_key}::text, ${recordId}::uuid, ${userId}::uuid)`);
      await this.replyEphemeral(responseUrl, `Filed as a ${ws.default_register_key} record: ${this.appUrl() ?? ''}/registers/${ws.default_register_key}/records/${recordId}`);
    } catch (e) {
      await this.replyEphemeral(responseUrl, `Could not file the message: ${e instanceof ProblemException ? (e.getResponse() as { detail?: string }).detail ?? e.message : 'failed'}`.slice(0, 500));
    }
  }
}
