import { ApiError, api, type RequestOptions } from '@/api/client';
import type { RegisterRecordInput, RegisterRecordPatch } from '@/api/types';
import { OFFLINE_KINDS, type FieldAction, type FieldActionKind } from './fieldOutbox';
import { outcomeOfError, registerFieldSender, type Sender, type SendOutcome } from './fieldSync';
import {
  conflictInboxItem,
  planOfflineConflictRecovery,
  resolveConflictInboxItem,
  type ConflictChoice,
  type ConflictInboxItem,
  type ConflictResolution,
  type FieldValues,
  type OfflineConflictRecoverySettings,
  type OfflineRecoveryPlan,
} from './offlineConflictRecovery';

/**
 * FT-01: offline register-record entry + task completion (features best-practice review §FT-01). The three outbox kinds, sent through the
 * registered-sender pattern of lib/fieldSync.ts — the queue, the order, the 5 tries and the "attention" queue are unchanged.
 *
 *  - record_create: POST /registers/{key}/records with the input typed offline. The action id is the Idempotency-Key, so a replay after a lost
 *    answer returns the first answer and never creates a second record. The server re-validates everything (rights, rules, required fields).
 *  - record_edit: PATCH /registers/{key}/records/{id} with the version read on the device. Before sending, the sender reads the record: when it is
 *    gone, its version moved, or it left `entry` (an approved record is a new version, never a patch), the action needs attention and nothing is
 *    overwritten. A conflict is never auto-resolved by overwriting the server.
 *  - task_complete: POST /tasks/{id}/submit with the version read on the device. Before sending, the sender reads the task: when it is already
 *    submitted (in_review / in_approval / approved / awaiting_confirmation) the action is done with a note, not an error; when it is locked, N/A,
 *    skipped, suspended or retired it needs attention. Approving or rejecting is never offline: those kinds do not exist here.
 *
 * The senders take the transport as an argument so the tests can pass a fake one; the app passes the real `api` client (the default).
 */

/** The calls the senders need; the real `api` client satisfies this shape. */
export interface FieldOfflineClient {
  get<T>(path: string, opts?: RequestOptions): Promise<T>;
  post<T>(path: string, opts?: RequestOptions): Promise<T>;
  patch<T>(path: string, opts?: RequestOptions): Promise<T>;
}

export interface RecordCreatePayload { registerKey: string; input: RegisterRecordInput }
export interface RecordEditPayload { registerKey: string; recordId: string; version: number; patch: RegisterRecordPatch }
export interface TaskCompletePayload { taskId: string; version: number }

const refused = (reason: string, message: string): SendOutcome => ({ kind: 'refused', reason, message });

const textOf = (p: Record<string, unknown>, key: string): string | undefined => (typeof p[key] === 'string' && p[key] ? (p[key] as string) : undefined);
const numOf = (p: Record<string, unknown>, key: string): number | undefined => (typeof p[key] === 'number' ? (p[key] as number) : undefined);

interface ServerRecord { id: string; version: number; state: string }
interface ServerTask { id: string; version: number; state: string }

/** A task already past submission: completing it again is nothing to do. */
const TASK_ALREADY_SUBMITTED = ['in_review', 'in_approval', 'approved', 'awaiting_confirmation'];
/** A task completion starts from here only. */
const TASK_COMPLETABLE = ['open', 'entry'];

const recordCreate = (client: FieldOfflineClient): Sender => async (a: FieldAction) => {
  const p = a.payload ?? {};
  const registerKey = textOf(p, 'registerKey');
  const input = p.input as RegisterRecordInput | undefined;
  if (!registerKey || !input || typeof input !== 'object') return refused('invalid_payload', a.kind);
  try {
    await client.post(`/registers/${registerKey}/records`, { body: input, idempotencyKey: a.id });
    return { kind: 'ok' };
  } catch (e) { return outcomeOfError(e); }
};

const recordEdit = (client: FieldOfflineClient): Sender => async (a: FieldAction) => {
  const p = a.payload ?? {};
  const registerKey = textOf(p, 'registerKey');
  const recordId = textOf(p, 'recordId');
  const version = numOf(p, 'version');
  const patch = p.patch as RegisterRecordPatch | undefined;
  if (!registerKey || !recordId || version === undefined || !patch || typeof patch !== 'object') return refused('invalid_payload', a.kind);
  let rec: ServerRecord;
  try {
    rec = await client.get<ServerRecord>(`/registers/${registerKey}/records/${recordId}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return refused('already_changed', 'record gone');
    return outcomeOfError(e);
  }
  if (rec.version !== version) return refused('already_changed', 'record changed');
  if (rec.state !== 'entry') return refused('already_changed', `record is ${rec.state}`);
  try {
    await client.patch(`/registers/${registerKey}/records/${recordId}`, { version, body: patch, idempotencyKey: a.id });
    return { kind: 'ok' };
  } catch (e) { return outcomeOfError(e); }
};

const taskComplete = (client: FieldOfflineClient): Sender => async (a: FieldAction) => {
  const p = a.payload ?? {};
  const taskId = textOf(p, 'taskId');
  const version = numOf(p, 'version');
  if (!taskId || version === undefined) return refused('invalid_payload', a.kind);
  let task: ServerTask;
  try {
    task = await client.get<ServerTask>(`/tasks/${taskId}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return refused('already_changed', 'task gone');
    return outcomeOfError(e);
  }
  if (TASK_ALREADY_SUBMITTED.includes(task.state)) return { kind: 'skip', note: task.state };
  if (!TASK_COMPLETABLE.includes(task.state)) return refused('already_changed', `task is ${task.state}`);
  try {
    await client.post(`/tasks/${taskId}/submit`, { version, idempotencyKey: a.id });
    return { kind: 'ok' };
  } catch (e) { return outcomeOfError(e); }
};

/** The three senders, keyed by outbox kind. */
export const createFieldOfflineSenders = (client: FieldOfflineClient = api): Record<string, Sender> => ({
  record_create: recordCreate(client),
  record_edit: recordEdit(client),
  task_complete: taskComplete(client),
});

/** The field-level recovery plan for a queued edit whose server version moved on (off by
 *  default: manual review, exactly as the senders above behave). Nothing is overwritten here;
 *  an auto-merged plan only rebases non-overlapping fields for a fresh send. */
export const planRecordEditRecovery = (
  settings: Partial<OfflineConflictRecoverySettings> | null | undefined,
  base: FieldValues,
  local: FieldValues,
  server: FieldValues,
): OfflineRecoveryPlan => planOfflineConflictRecovery(settings, base, local, server);

/** One conflict-inbox item for a queued edit (same shape on mobile and web). */
export const recordEditConflictInboxItem = (
  settings: Partial<OfflineConflictRecoverySettings> | null | undefined,
  id: string,
  recordId: string,
  serverVersion: number,
  base: FieldValues,
  local: FieldValues,
  server: FieldValues,
): ConflictInboxItem =>
  conflictInboxItem(settings, id, recordId, serverVersion, planOfflineConflictRecovery(settings, base, local, server));

/** Resolve an inbox item by per-field choice; audit + owner notify ride in the result. */
export const resolveRecordEditConflict = (
  settings: Partial<OfflineConflictRecoverySettings> | null | undefined,
  item: ConflictInboxItem,
  server: FieldValues,
  choices: Record<string, ConflictChoice>,
): ConflictResolution => resolveConflictInboxItem(settings, item, server, choices);

/** Registers the three FT-01 senders with the outbox (a later registration replaces them, as with any kind). */
export const registerFieldOfflineSenders = (client: FieldOfflineClient = api): void => {
  const senders = createFieldOfflineSenders(client);
  for (const kind of OFFLINE_KINDS) registerFieldSender(kind, senders[kind as FieldActionKind]!);
};
