import type { AppliedEffect, AutomationAction, AutomationActionKind, AutomationEvent, PlannedEffect } from './automation-action';

/**
 * The adapters of the automation rule builder over the mechanisms that exist: notify (personal alert rules, 0838), set_field (close-fills rules, 0772) and
 * propose_version (cross-module link triggers, 0629). Each one is a thin call to a one-record SQL function of migration 1169, so the builder writes in no way
 * the existing mechanisms do not. `plan` only reads the event and checks the params; `apply` calls the function as the signed-in caller (their rights and
 * region, their audit). A rule never fails the event it reacts to: the runner logs a failing effect and goes on.
 */
export interface AutomationDb {
  /** Calls one `automation_*` function with its positional arguments and returns its single value. */
  call(fn: 'automation_notify' | 'automation_set_field' | 'automation_propose_version', args: unknown[]): Promise<unknown>;
}

type Params = Record<string, unknown>;
type Err = { path: string; code: string };

const FIELD = /^[a-z][a-z0-9_]{0,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown): v is string => typeof v === 'string';

/** Replaces `{code}` and `{field_code}` in a text with the value of the field of the record after the change; a missing field gives an empty text. */
export function fillTemplate(text: string, ev: AutomationEvent): string {
  return text.replace(/\{([a-z][a-z0-9_]{0,40})\}/g, (_m, k: string) => {
    const v = k === 'state' ? ev.after.state : ev.after[k];
    return v === undefined || v === null ? '' : String(v);
  });
}

interface NotifyEffect { record_id: string; recipient: 'creator' | 'ball_in_court'; title: string; body: string }
interface SetFieldEffect { record_id: string; field: string; value: string | number | boolean }
interface ProposeEffect { record_id: string; trigger_id: string }

export class NotifyAction implements AutomationAction {
  readonly kind: AutomationActionKind = 'notify';
  constructor(private readonly db: AutomationDb) {}
  validate(p: Params): Err[] {
    const e: Err[] = [];
    if (p.recipient !== 'creator' && p.recipient !== 'ball_in_court') e.push({ path: '/recipient', code: 'invalid' });
    if (!str(p.title) || p.title.trim() === '' || p.title.length > 120) e.push({ path: '/title', code: 'invalid' });
    if (!str(p.body) || p.body.trim() === '' || p.body.length > 500) e.push({ path: '/body', code: 'invalid' });
    return e;
  }
  async plan(p: Params, ev: AutomationEvent): Promise<PlannedEffect[]> {
    if (this.validate(p).length) throw new Error('invalid_params');
    const title = fillTemplate(p.title as string, ev).trim();
    const body = fillTemplate(p.body as string, ev).trim();
    if (title === '' || body === '') return [];
    const recipient = p.recipient as NotifyEffect['recipient'];
    const eff: NotifyEffect = { record_id: ev.record_id, recipient, title: title.slice(0, 120), body: body.slice(0, 500) };
    return [{ kind: 'notify', summary: `Notify the ${recipient === 'creator' ? 'creator' : 'person holding the ball'} of the record: ${eff.title}`, effect: eff }];
  }
  async apply(e: PlannedEffect): Promise<void> {
    const x = e.effect as NotifyEffect;
    await this.db.call('automation_notify', [x.record_id, x.recipient, x.title, x.body]);
  }
}

export class SetFieldAction implements AutomationAction {
  readonly kind: AutomationActionKind = 'set_field';
  constructor(private readonly db: AutomationDb) {}
  validate(p: Params): Err[] {
    const e: Err[] = [];
    if (!str(p.field) || !FIELD.test(p.field)) e.push({ path: '/field', code: 'invalid' });
    const v = p.value;
    if (!(str(v) && v !== '' && v.length <= 1000) && typeof v !== 'number' && typeof v !== 'boolean') e.push({ path: '/value', code: 'invalid' });
    if (typeof v === 'number' && !Number.isFinite(v)) e.push({ path: '/value', code: 'invalid' });
    return e;
  }
  /** Nothing to do when the field already holds a value in the event (the function also refuses it in the database: empty fields only). */
  async plan(p: Params, ev: AutomationEvent): Promise<PlannedEffect[]> {
    if (this.validate(p).length) throw new Error('invalid_params');
    const field = p.field as string;
    const cur = ev.after[field];
    if (cur !== undefined && cur !== null && cur !== '') return [];
    const eff: SetFieldEffect = { record_id: ev.record_id, field, value: p.value as SetFieldEffect['value'] };
    return [{ kind: 'set_field', summary: `Fill the empty field ${field} with ${JSON.stringify(eff.value)}`, effect: eff }];
  }
  async apply(e: PlannedEffect): Promise<void> {
    const x = e.effect as SetFieldEffect;
    const filled = await this.db.call('automation_set_field', [x.record_id, x.field, JSON.stringify(x.value)]);
    if (filled === false) throw new Error('field_not_filled');   // the record left entry or the field got a value meanwhile: logged, nothing written
  }
}

export class ProposeVersionAction implements AutomationAction {
  readonly kind: AutomationActionKind = 'propose_version';
  constructor(private readonly db: AutomationDb) {}
  validate(p: Params): Err[] {
    return str(p.trigger_id) && UUID.test(p.trigger_id) ? [] : [{ path: '/trigger_id', code: 'invalid' }];
  }
  async plan(p: Params, ev: AutomationEvent): Promise<PlannedEffect[]> {
    if (this.validate(p).length) throw new Error('invalid_params');
    const eff: ProposeEffect = { record_id: ev.record_id, trigger_id: p.trigger_id as string };
    return [{ kind: 'propose_version', summary: 'Propose a new version of the linked record (a holder makes it; nothing is written in place)', effect: eff }];
  }
  async apply(e: PlannedEffect): Promise<void> {
    const x = e.effect as ProposeEffect;
    await this.db.call('automation_propose_version', [x.trigger_id, x.record_id]);
  }
}

/** The registry the runner takes: the three adapters of this change. `create_task` is registered where the Issues register adapter lives. */
export function buildAdapters(db: AutomationDb): Map<AutomationActionKind, AutomationAction> {
  const all: AutomationAction[] = [new NotifyAction(db), new SetFieldAction(db), new ProposeVersionAction(db)];
  return new Map(all.map((a) => [a.kind, a]));
}

export type { AppliedEffect };
