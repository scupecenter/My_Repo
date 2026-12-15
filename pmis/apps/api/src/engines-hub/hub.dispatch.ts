import { z } from 'zod';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { rejectForgedScope, type Ai48Op } from '../ai-design48/persisted';
import {
  CONCERNS, assessRegistry, doorMigrationPlan, qualityGate,
  hubHealth, retryPlan, replayDecision, type HubThresholds,
} from './hub.rules';

const f = (name: string, label_en: string, label_ar: string, type: 'text' | 'textarea' | 'number' | 'boolean' | 'select' = 'text', options?: string[]) =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });

export const HUB_OPS: Ai48Op[] = [
  { op: 'engine_registry', item: 'APPROVED-12', write: false, fields: [
    f('entries', 'Engine entries (JSON)', 'مدخلات المحركات', 'textarea')] },
  { op: 'door_migration_plan', item: 'APPROVED-12', write: false, fields: [
    f('concern', 'Concern', 'المجال', 'select', [...CONCERNS]),
    f('sharedDoor', 'Shared door', 'الباب المشترك'),
    f('parityChecksPassed', 'Parity checks passed', 'نجحت فحوص التكافؤ', 'boolean')] },
  { op: 'quality_gate', item: 'APPROVED-12', write: false, fields: [
    f('openFindings', 'Open findings', 'النتائج المفتوحة', 'number')] },
  { op: 'hub_health', item: 'PLATREV-26', write: false, fields: [
    f('samples', 'Connector samples (JSON)', 'عينات الموصلات', 'textarea')] },
  { op: 'retry_plan', item: 'PLATREV-26', write: false, fields: [
    f('attempt', 'Attempt', 'المحاولة', 'number'), f('letterId', 'Letter id', 'معرف الرسالة')] },
  { op: 'replay_decision', item: 'PLATREV-26', write: true, fields: [
    f('humanApproved', 'Human approved', 'اعتماد بشري', 'boolean'),
    f('replayCount', 'Replay count', 'عدد الإعادات', 'number')] },
];

const entry = z.object({
  concern: z.enum(['calendar', 'comments', 'data_quality']),
  sharedDoor: z.string().trim().min(1).max(120),
  legacyDoors: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
  switchEnabled: z.boolean().default(false),
  consumers: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
}).strict();

const sample = z.object({
  kind: z.string().trim().min(1).max(60),
  enabled: z.boolean().default(false),
  lastSyncAt: z.string().datetime().nullable().default(null),
  lagMinutes: z.number().min(0).max(100000).nullable().default(null),
  attempts: z.number().int().min(0).max(1000000).default(0),
  errors: z.number().int().min(0).max(1000000).default(0),
  deadLetters: z.number().int().min(0).max(100000).default(0),
}).strict();

function thresholds(s: Record<string, unknown>): HubThresholds {
  const n = (k: string, d: number) => (typeof s[k] === 'number' && Number.isFinite(s[k] as number) ? (s[k] as number) : d);
  return {
    lagWarnMinutes: n('lagWarnMinutes', 60), lagCriticalMinutes: n('lagCriticalMinutes', 240),
    errorRateWarnPct: n('errorRateWarnPct', 5), errorRateCriticalPct: n('errorRateCriticalPct', 20),
    deadLetterWarn: n('deadLetterWarn', 1),
  };
}

export function runHub(op: string, raw: Record<string, unknown>, settings: Record<string, unknown>): Record<string, unknown> {
  rejectForgedScope(raw);
  const num = (k: string, d: number) => (typeof settings[k] === 'number' ? (settings[k] as number) : d);
  switch (op) {
    case 'engine_registry': {
      const b = parse(z.object({ entries: z.array(entry).max(12) }).strict(), raw);
      return { item: 'APPROVED-12', ...assessRegistry(b.entries) };
    }
    case 'door_migration_plan': {
      const b = parse(z.object({ entry, parityChecksPassed: z.boolean().default(false) }).strict(), raw);
      return { item: 'APPROVED-12', ...doorMigrationPlan(b.entry, b.parityChecksPassed) };
    }
    case 'quality_gate': {
      const b = parse(z.object({
        enabledChecks: z.array(z.string().max(60)).max(20).default([]),
        requiredChecks: z.array(z.string().max(60)).max(20).default([]),
        openFindings: z.number().int().min(0).default(0),
        maxOpenFindings: z.number().int().min(0).default(0),
      }).strict(), raw);
      return { item: 'APPROVED-12', ...qualityGate(b.enabledChecks, b.requiredChecks, b.openFindings, b.maxOpenFindings) };
    }
    case 'hub_health': {
      const b = parse(z.object({ samples: z.array(sample).max(50) }).strict(), raw);
      return { item: 'PLATREV-26', ...hubHealth(b.samples, thresholds(settings)) };
    }
    case 'retry_plan': {
      const b = parse(z.object({
        attempt: z.number().int().min(0).max(100), letterId: z.string().max(128).default(''),
      }).strict(), raw);
      return { item: 'PLATREV-26', ...retryPlan(b.attempt, num('retryBaseSeconds', 30), num('retryMaxSeconds', 3600), num('retryMaxAttempts', 5), b.letterId) };
    }
    case 'replay_decision': {
      const b = parse(z.object({
        connectorEnabled: z.boolean().default(false), humanApproved: z.boolean().default(false),
        replayCount: z.number().int().min(0).default(0),
        idempotencyKeyPresent: z.boolean().default(false), payloadStillValid: z.boolean().default(false),
      }).strict(), raw);
      return { item: 'PLATREV-26', ...replayDecision({ ...b, replayMaxPerLetter: num('replayMaxPerLetter', 3) }) };
    }
    default:
      throw new ProblemException(422, 'validation_failed', { detail: `unknown engines-hub operation ${op}` });
  }
}
