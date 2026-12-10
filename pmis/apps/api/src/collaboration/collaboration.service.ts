import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';

const reason = z.string().trim().min(3).max(500);
const uuid = z.string().uuid();
const jsonObject = z.record(z.string(), z.unknown());
const settingSchema = z.object({ enabled: z.boolean(), config: jsonObject.optional(), reason }).strict();
const canvasSchema = z.object({
  kind: z.enum(['mind_map', 'whiteboard']),
  title: z.string().trim().min(1).max(200),
  document: jsonObject,
  visibility: z.enum(['private', 'shared']).default('private'),
  reason,
}).strict();
const canvasMemberSchema = z.object({ user_id: uuid, role: z.enum(['viewer', 'editor']).nullable(), reason }).strict();
const deleteSchema = z.object({ reason }).strict();
const gallerySchema = z.object({
  kind: z.enum(['register', 'document', 'board']),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).default(''),
  category: z.string().trim().min(1).max(80).default('general'),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  payload: jsonObject,
  published: z.boolean().default(false),
  reason,
}).strict();
const channelSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/, 'Lowercase letters, digits and dashes.'),
  topic: z.string().max(500).default(''),
  visibility: z.enum(['public', 'private']).default('public'),
  reason,
}).strict();
const messageSchema = z.object({ body: z.string().trim().min(1).max(4000), parent_id: uuid.optional() }).strict();
const callSchema = z.object({
  provider: z.string().trim().min(1).max(80),
  join_url: z.string().url().startsWith('https://').optional(),
  reason,
}).strict();
const videoCommentSchema = z.object({
  media_ref: z.string().trim().min(1).max(300),
  timestamp_ms: z.number().int().min(0),
  pin_x: z.number().min(0).max(1).optional(),
  pin_y: z.number().min(0).max(1).optional(),
  body: z.string().trim().min(1).max(4000),
  parent_id: uuid.optional(),
}).strict();
const resolveSchema = z.object({ resolved: z.boolean(), reason }).strict();
const agentSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).default(''),
  trigger_kind: z.enum(['manual', 'schedule', 'event']).default('manual'),
  schedule: z.string().max(200).optional(),
  instructions: z.string().max(8000).default(''),
  enabled: z.boolean().default(false),
  reason,
}).strict();
const proposalSchema = z.object({
  title: z.string().trim().min(1).max(200),
  action: jsonObject.default({}),
  rationale: z.string().max(4000).default(''),
}).strict();
const decideSchema = z.object({ decision: z.enum(['approved', 'rejected']), reason }).strict();

function idOr404(id: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
  return id;
}

/**
 * FT-35/36/37/40/41/44 (migration 8060): collaboration lane. Mind maps and whiteboards share one canvas
 * document model; the template gallery publishes starter payloads; chat channels carry threaded messages;
 * calls and autonomous agents are OFF by default behind admin switches, and agents are proposal-only —
 * approving a proposal records a human decision and executes nothing (there is no execution door).
 * All state changes go through the audited SQL doors in migration 8060.
 */
@Injectable()
export class CollaborationService {
  constructor(private readonly db: DbService) {}

  private async one(sql: Prisma.Sql) {
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(sql);
    return r[0]!.j;
  }

  settings() {
    return this.one(Prisma.sql`SELECT collaboration_settings_list() AS j`);
  }
  saveSetting(key: string, raw: unknown) {
    const b = parse(settingSchema, raw);
    return this.one(Prisma.sql`SELECT collaboration_setting_save(${key}::text, ${b.enabled}::boolean,
      ${b.config ? JSON.stringify(b.config) : null}::jsonb, ${b.reason}::text) AS j`);
  }

  canvasList() {
    return this.one(Prisma.sql`SELECT canvas_list() AS j`);
  }
  canvasSave(id: string | undefined, ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(canvasSchema, raw);
    return this.one(Prisma.sql`SELECT canvas_save(${id ? idOr404(id) : null}::uuid, ${b.kind}::text, ${b.title}::text,
      ${JSON.stringify(b.document)}::jsonb, ${b.visibility}::text, ${b.reason}::text, ${version}::int) AS j`);
  }
  canvasMember(id: string, raw: unknown) {
    const b = parse(canvasMemberSchema, raw);
    return this.one(Prisma.sql`SELECT canvas_member_save(${idOr404(id)}::uuid, ${b.user_id}::uuid,
      ${b.role}::text, ${b.reason}::text) AS j`);
  }
  canvasDelete(id: string, raw: unknown) {
    const b = parse(deleteSchema, raw);
    return this.one(Prisma.sql`SELECT canvas_delete(${idOr404(id)}::uuid, ${b.reason}::text) AS j`);
  }

  galleryList() {
    return this.one(Prisma.sql`SELECT gallery_list() AS j`);
  }
  gallerySave(id: string | undefined, ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(gallerySchema, raw);
    return this.one(Prisma.sql`SELECT gallery_save(${id ? idOr404(id) : null}::uuid, ${b.kind}::text, ${b.title}::text,
      ${b.description}::text, ${b.category}::text, ${b.tags}::text[], ${JSON.stringify(b.payload)}::jsonb,
      ${b.published}::boolean, ${b.reason}::text, ${version}::int) AS j`);
  }
  galleryInstantiate(id: string, raw: unknown) {
    const b = parse(deleteSchema, raw);
    return this.one(Prisma.sql`SELECT gallery_instantiate(${idOr404(id)}::uuid, ${b.reason}::text) AS j`);
  }

  channelList() {
    return this.one(Prisma.sql`SELECT channel_list() AS j`);
  }
  channelSave(id: string | undefined, raw: unknown) {
    const b = parse(channelSchema, raw);
    return this.one(Prisma.sql`SELECT channel_save(${id ? idOr404(id) : null}::uuid, ${b.name}::text,
      ${b.topic}::text, ${b.visibility}::text, ${b.reason}::text) AS j`);
  }
  channelJoin(id: string) {
    return this.one(Prisma.sql`SELECT channel_join(${idOr404(id)}::uuid) AS j`);
  }
  channelMessages(id: string) {
    return this.one(Prisma.sql`SELECT channel_messages(${idOr404(id)}::uuid) AS j`);
  }
  channelMessagePost(id: string, raw: unknown) {
    const b = parse(messageSchema, raw);
    return this.one(Prisma.sql`SELECT channel_message_post(${idOr404(id)}::uuid, ${b.body}::text,
      ${b.parent_id ?? null}::uuid) AS j`);
  }
  callStart(id: string, raw: unknown) {
    const b = parse(callSchema, raw);
    return this.one(Prisma.sql`SELECT call_start(${idOr404(id)}::uuid, ${b.provider}::text,
      ${b.join_url ?? null}::text, ${b.reason}::text) AS j`);
  }
  callEnd(id: string, raw: unknown) {
    const b = parse(deleteSchema, raw);
    return this.one(Prisma.sql`SELECT call_end(${idOr404(id)}::uuid, ${b.reason}::text) AS j`);
  }

  videoComments(mediaRef: string) {
    return this.one(Prisma.sql`SELECT video_comment_list(${mediaRef}::text) AS j`);
  }
  videoCommentSave(raw: unknown) {
    const b = parse(videoCommentSchema, raw);
    return this.one(Prisma.sql`SELECT video_comment_save(${b.media_ref}::text, ${b.timestamp_ms}::int,
      ${b.pin_x ?? null}::numeric, ${b.pin_y ?? null}::numeric, ${b.body}::text, ${b.parent_id ?? null}::uuid) AS j`);
  }
  videoCommentResolve(id: string, raw: unknown) {
    const b = parse(resolveSchema, raw);
    return this.one(Prisma.sql`SELECT video_comment_resolve(${idOr404(id)}::uuid, ${b.resolved}::boolean, ${b.reason}::text) AS j`);
  }

  agentList() {
    return this.one(Prisma.sql`SELECT agent_list() AS j`);
  }
  agentSave(id: string | undefined, ifMatch: string | undefined, raw: unknown) {
    const version = parseIfMatch(ifMatch);
    const b = parse(agentSchema, raw);
    return this.one(Prisma.sql`SELECT agent_save(${id ? idOr404(id) : null}::uuid, ${b.name}::text,
      ${b.description}::text, ${b.trigger_kind}::text, ${b.schedule ?? null}::text, ${b.instructions}::text,
      ${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
  }
  proposalCreate(agentId: string, raw: unknown) {
    const b = parse(proposalSchema, raw);
    return this.one(Prisma.sql`SELECT agent_proposal_create(${idOr404(agentId)}::uuid, ${b.title}::text,
      ${JSON.stringify(b.action)}::jsonb, ${b.rationale}::text) AS j`);
  }
  proposalDecide(id: string, raw: unknown) {
    const b = parse(decideSchema, raw);
    return this.one(Prisma.sql`SELECT agent_proposal_decide(${idOr404(id)}::uuid, ${b.decision}::text, ${b.reason}::text) AS j`);
  }
}
