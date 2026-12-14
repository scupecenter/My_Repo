/**
 * Project initiation stakeholder/communications context and
 * configuration/change management — carrier #3915
 * (agent/pmo-bundle-j4-features).
 *
 * What already exists in this carrier and is NOT rebuilt here: the
 * stakeholder register with influence/interest and the 25-cell map,
 * communication plans/items (planning only; sending stays with the
 * notification system) in migration 9697; change control boards,
 * CCB members, change requests with automatic codes, decisions, the
 * portfolio change log and baseline re-freeze in migration 9692;
 * and the PLC-072/073 change/feasibility rules with their stored
 * settings and compute-only assess door.
 *
 * This slice adds the initiation context on top of those engines:
 *  1. Stakeholder/communications context for the initiation package:
 *     each stakeholder is bound to the project and its initiation
 *     phase, with role, influence/interest, engagement strategy,
 *     communication channel/cadence and owner; a communication is
 *     planned, never sent, until an authorized approver releases it.
 *  2. Configuration management: configuration items are versioned,
 *     owned, related to each other and to the baseline they belong
 *     to; an approved item is superseded by a new version, never
 *     edited in place.
 *  3. A justified change request: justification, scope in/out, the
 *     full PLC-072 impact assessment, the configuration items it
 *     touches, and the version it will create. Approval (never by
 *     the requester) creates the new configuration/baseline version
 *     and keeps the previous one; rejection needs a reason. The
 *     relations, triggers and automation that approval fires are
 *     declared up front and gated by stored settings with locked
 *     guards, so nothing fires silently.
 *
 * Pure module: it decides and builds records, it writes nothing.
 * The assess door in pmo-features.service is compute-only and reads
 * the stored settings alone. No completion claim.
 */
import {
  PLC_CHANGE_IMPACT_DIMENSIONS,
  type PlcChangeImpactDimension,
} from './plc-change-feasibility-rules';

function fail(message: string): never {
  throw new Error(`initiation stakeholder/configuration: ${message}`);
}
function req(value: string | null | undefined, label: string): string {
  if (!value || !value.trim()) fail(`${label} is required`);
  return value.trim();
}
function reqList(values: string[], label: string): string[] {
  const clean = values.map((v) => v.trim()).filter(Boolean);
  if (!clean.length) fail(`${label} needs at least one entry`);
  return clean;
}

/* ------------------------------------------------------------------ */
/* 1. Stakeholder / communications initiation context                  */
/* ------------------------------------------------------------------ */

export type EngagementStrategy =
  | 'manage-closely' | 'keep-satisfied' | 'keep-informed' | 'monitor';
export type CommunicationChannel = 'in-app' | 'email' | 'sms' | 'whatsapp';

export function engagementStrategy(influence: number, interest: number): EngagementStrategy {
  for (const [label, v] of [['influence', influence], ['interest', interest]] as const) {
    if (!Number.isInteger(v) || v < 1 || v > 5) fail(`${label} is an integer from 1 to 5`);
  }
  if (influence >= 4 && interest >= 4) return 'manage-closely';
  if (influence >= 4) return 'keep-satisfied';
  if (interest >= 4) return 'keep-informed';
  return 'monitor';
}

export interface InitiationStakeholder {
  id: string;
  projectCode: string;
  /** Initiation phase/stage this context belongs to. */
  phaseCode: string;
  name: string;
  role: string;
  influence: number;
  interest: number;
  /** Named owner of the relationship; never ownerless. */
  ownerId: string;
  channel: CommunicationChannel;
  cadence: string;
  /** What this stakeholder must approve or be consulted on at initiation. */
  decisionRights: string[];
}

export function assertInitiationStakeholder(
  input: InitiationStakeholder,
): InitiationStakeholder & { strategy: EngagementStrategy } {
  req(input.id, 'stakeholder id');
  req(input.projectCode, 'stakeholder project');
  req(input.phaseCode, 'stakeholder initiation phase');
  req(input.name, 'stakeholder name');
  req(input.role, 'stakeholder role');
  req(input.ownerId, 'stakeholder owner');
  req(input.cadence, 'communication cadence');
  if (!['in-app', 'email', 'sms', 'whatsapp'].includes(input.channel)) {
    fail(`unknown communication channel ${String(input.channel)}`);
  }
  reqList(input.decisionRights, 'stakeholder decision rights');
  return { ...input, strategy: engagementStrategy(input.influence, input.interest) };
}

export interface InitiationCommunication {
  id: string;
  projectCode: string;
  stakeholderIds: string[];
  subject: string;
  channel: CommunicationChannel;
  /** Planned only: sending stays with the notification system and
   * happens only after an authorized release. */
  state: 'planned' | 'released';
  releasedBy?: string;
}

export function assertInitiationCommunication(
  input: InitiationCommunication,
  knownStakeholderIds: string[],
): InitiationCommunication {
  req(input.id, 'communication id');
  req(input.projectCode, 'communication project');
  req(input.subject, 'communication subject');
  reqList(input.stakeholderIds, 'communication stakeholders');
  const unknown = input.stakeholderIds.filter((id) => !knownStakeholderIds.includes(id));
  if (unknown.length) {
    fail(`communication names stakeholders outside the initiation context: ${unknown.join(', ')}`);
  }
  if (input.state === 'released') req(input.releasedBy, 'communication releaser');
  return input;
}

/** A planned initiation communication is released only by an
 * authorized approver; planning alone never sends anything. */
export function releaseInitiationCommunication(
  input: InitiationCommunication,
  knownStakeholderIds: string[],
  actorId: string,
  grants: string[],
): InitiationCommunication {
  assertInitiationCommunication({ ...input, state: 'planned' }, knownStakeholderIds);
  if (input.state === 'released') fail('this communication was already released');
  if (!grants.includes('approvals.approve') && !grants.includes('change_control.approve')) {
    fail('releasing an initiation communication needs approvals.approve');
  }
  return { ...input, state: 'released', releasedBy: req(actorId, 'communication releaser') };
}

/* ------------------------------------------------------------------ */
/* 2. Configuration management                                         */
/* ------------------------------------------------------------------ */

export type ConfigurationItemState = 'draft' | 'approved' | 'superseded';

export interface ConfigurationItem {
  id: string;
  projectCode: string;
  name: string;
  kind: string;
  version: number;
  state: ConfigurationItemState;
  ownerId: string;
  /** Baseline version this item belongs to. */
  baselineVersion: number;
  /** Related configuration items (same project). */
  relations: string[];
  approvedBy?: string;
}

export function assertConfigurationItem(input: ConfigurationItem): ConfigurationItem {
  req(input.id, 'configuration item id');
  req(input.projectCode, 'configuration item project');
  req(input.name, 'configuration item name');
  req(input.kind, 'configuration item kind');
  req(input.ownerId, 'configuration item owner');
  if (!Number.isInteger(input.version) || input.version < 1) {
    fail('configuration item version is a positive version number');
  }
  if (!Number.isInteger(input.baselineVersion) || input.baselineVersion < 1) {
    fail('configuration item baseline version is a positive version number');
  }
  if (input.relations.includes(input.id)) {
    fail('a configuration item never relates to itself');
  }
  if (input.state === 'approved') req(input.approvedBy, 'configuration item approver');
  return input;
}

/** An approved configuration item is never edited in place: change
 * supersedes it with the next version and keeps the previous one. */
export function supersedeConfigurationItem(
  current: ConfigurationItem,
  patch: Partial<Pick<ConfigurationItem, 'name' | 'kind' | 'ownerId' | 'relations'>>,
  approvedBy: string,
  newBaselineVersion: number,
): { superseded: ConfigurationItem; next: ConfigurationItem } {
  assertConfigurationItem(current);
  if (current.state !== 'approved') {
    fail(`only an approved configuration item is superseded; this one is ${current.state}`);
  }
  const next: ConfigurationItem = assertConfigurationItem({
    ...current, ...patch,
    version: current.version + 1,
    state: 'approved',
    baselineVersion: newBaselineVersion,
    approvedBy: req(approvedBy, 'configuration item approver'),
  });
  return { superseded: { ...current, state: 'superseded' }, next };
}

/* ------------------------------------------------------------------ */
/* 3. Justified change request with declared triggers/automation       */
/* ------------------------------------------------------------------ */

export interface InitiationChangeRequest {
  id: string;
  projectCode: string;
  title: string;
  /** Why the change is needed; an unjustified change is refused. */
  justification: string;
  scopeIn: string[];
  scopeOut: string[];
  impacts: Partial<Record<PlcChangeImpactDimension, string>>;
  /** Configuration items the change touches. */
  configurationItemIds: string[];
  /** Stakeholders to notify on decision (initiation context). */
  notifyStakeholderIds: string[];
  requestedBy: string;
  currentBaselineVersion: number;
}

export function assertInitiationChangeRequest(
  input: InitiationChangeRequest,
): InitiationChangeRequest {
  req(input.id, 'change request id');
  req(input.projectCode, 'change project');
  req(input.title, 'change title');
  req(input.justification, 'change justification');
  req(input.requestedBy, 'change requester');
  const scopeIn = reqList(input.scopeIn, 'change scope in');
  const scopeOut = reqList(input.scopeOut, 'change scope out');
  const overlap = scopeIn.filter((x) =>
    scopeOut.some((y) => y.toLowerCase() === x.toLowerCase()));
  if (overlap.length) fail(`change scope in/out overlap: ${overlap.join(', ')}`);
  const missing = PLC_CHANGE_IMPACT_DIMENSIONS.filter(
    (d) => !input.impacts[d]?.trim(),
  );
  if (missing.length) {
    fail(`a change request assesses impact on: ${missing.join(', ')} (PLC-072)`);
  }
  reqList(input.configurationItemIds, 'affected configuration items');
  if (!Number.isInteger(input.currentBaselineVersion) || input.currentBaselineVersion < 1) {
    fail('current baseline version is a positive version number');
  }
  return input;
}

/** Triggers/automation declared before the decision, fired only by
 * an approved change and only where the stored settings allow. */
export interface ChangeAutomationSettings {
  notifyStakeholdersOnDecision: boolean;
  refreezeBaselineOnApproval: boolean;
  updateCommunicationPlanOnApproval: boolean;
  /** Locked guard: automation never fires without an approved change. */
  automationNeedsApprovedChange: true;
  /** Locked guard: the requester never approves their own change. */
  requesterCannotApprove: true;
}

export const CHANGE_AUTOMATION_DEFAULTS: ChangeAutomationSettings = {
  notifyStakeholdersOnDecision: true,
  refreezeBaselineOnApproval: true,
  updateCommunicationPlanOnApproval: true,
  automationNeedsApprovedChange: true,
  requesterCannotApprove: true,
};

export type ChangeTrigger =
  | 'notify-stakeholders' | 'refreeze-baseline' | 'update-communication-plan'
  | 'supersede-configuration-items';

export function decideInitiationChange(
  change: InitiationChangeRequest,
  decision: 'approved' | 'rejected',
  decidedBy: string,
  reason: string,
  settings: ChangeAutomationSettings,
): {
  decision: 'approved' | 'rejected';
  newBaselineVersion: number | null;
  previousBaselineVersion: number;
  triggersFired: ChangeTrigger[];
  decidedBy: string;
  reason: string;
} {
  assertInitiationChangeRequest(change);
  req(decidedBy, 'change decider');
  req(reason, 'change decision reason');
  if (settings.requesterCannotApprove && decidedBy === change.requestedBy) {
    fail('the change requester never decides their own change (PLC-072)');
  }
  if (decision === 'rejected') {
    return {
      decision, newBaselineVersion: null,
      previousBaselineVersion: change.currentBaselineVersion,
      triggersFired: settings.notifyStakeholdersOnDecision ? ['notify-stakeholders'] : [],
      decidedBy, reason,
    };
  }
  const triggers: ChangeTrigger[] = ['supersede-configuration-items'];
  if (settings.refreezeBaselineOnApproval) triggers.push('refreeze-baseline');
  if (settings.notifyStakeholdersOnDecision) triggers.push('notify-stakeholders');
  if (settings.updateCommunicationPlanOnApproval) triggers.push('update-communication-plan');
  return {
    decision,
    newBaselineVersion: change.currentBaselineVersion + 1,
    previousBaselineVersion: change.currentBaselineVersion,
    triggersFired: triggers,
    decidedBy, reason,
  };
}

/** Compute-only initiation context assessment: stakeholders,
 * communications, configuration items and one change request are
 * checked together so their relations agree before anything is
 * written. Writes nothing, sends nothing. */
export function assessInitiationContext(input: {
  stakeholders: InitiationStakeholder[];
  communications: InitiationCommunication[];
  configurationItems: ConfigurationItem[];
  change: InitiationChangeRequest | null;
}): {
  stakeholders: Array<InitiationStakeholder & { strategy: EngagementStrategy }>;
  communicationsPlanned: number;
  configurationItemsChecked: number;
  changeAssessed: boolean;
  writes: false;
  sends: false;
} {
  const stakeholders = input.stakeholders.map(assertInitiationStakeholder);
  const ids = stakeholders.map((s) => s.id);
  if (new Set(ids).size !== ids.length) fail('duplicate stakeholder id in the initiation context');
  const project = stakeholders[0]?.projectCode;
  for (const s of stakeholders) {
    if (project && s.projectCode !== project) {
      fail('the initiation context belongs to one project; cross-project stakeholders are refused');
    }
  }
  for (const c of input.communications) assertInitiationCommunication(c, ids);
  const items = input.configurationItems.map(assertConfigurationItem);
  const itemIds = items.map((i) => i.id);
  for (const item of items) {
    const unknown = item.relations.filter((r) => !itemIds.includes(r));
    if (unknown.length) {
      fail(`configuration item ${item.id} relates to unknown items: ${unknown.join(', ')}`);
    }
  }
  if (input.change) {
    assertInitiationChangeRequest(input.change);
    const unknownItems = input.change.configurationItemIds.filter(
      (id) => !itemIds.includes(id));
    if (unknownItems.length) {
      fail(`change touches unknown configuration items: ${unknownItems.join(', ')}`);
    }
    const unknownStakeholders = input.change.notifyStakeholderIds.filter(
      (id) => !ids.includes(id));
    if (unknownStakeholders.length) {
      fail(`change notifies stakeholders outside the initiation context: ${unknownStakeholders.join(', ')}`);
    }
  }
  return {
    stakeholders,
    communicationsPlanned: input.communications.length,
    configurationItemsChecked: items.length,
    changeAssessed: input.change !== null,
    writes: false,
    sends: false,
  };
}
