import { createHmac, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, makeUser, startApp, superDb, TEST_TOTP_ENC_KEY } from './helpers';
import { esignActivationProof, integrationEncKeys, ESIGN_ACTIVATION_PROOF_KEY, ESIGN_ACTIVATION_PROOF_TTL_MS } from '../src/integrations/external-integrations.service';
import {
  ESIGN_ASSURANCE_LEVELS, ESIGN_REQUIREMENTS, ESIGN_ROUTING_MODES, ESIGN_SCOPE_KINDS,
  ESIGN_SIGNER_STATES, esignActiveSignerSeqs, esignDeclineCloses, esignDigitallySigned,
  esignJourneyStage, esignQuorumReached,
  type EsignAssuranceLevel, type EsignJourneyStage, type EsignRequirement,
  type EsignRoutingMode, type EsignScopeKind, type EsignSignerProgress,
  type EsignSignerState, type EsignVerifyFacts,
} from '../src/engines/document-esign';

/**
 * E-sign envelope lifecycle (migration 12314, items 8/10/5): sequential/parallel routing,
 * quorum, deadline/reminders, signed idempotent webhook (forged/stale/duplicate/late rejected
 * or returned unchanged), landing once, per-scope provider adapter (disabling it blocks new
 * work, never invalidates old evidence), void/supersede, and the approval-level journey:
 * raise -> appears -> action -> return with reason -> state + approving entity visible to the
 * raising level -> automatic effect -> notification with a link.
 * The esign setting is shared with the other external-integration files, so each test saves
 * the exact config it needs and afterEach leaves esign disabled again.
 */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});
afterEach(async () => {
  const { api } = await adminApi(app, db);
  await api.call('put', '/settings/integrations/external/esign',
    { enabled: false, config: {}, reason: 'e-sign lifecycle test cleanup' });
});

const SECRET = 'test-integration-secret-0123456789';
const TAG = `${Date.now()}`;
const reason = 'e-sign envelope lifecycle test';


/** Seeds the fresh-test proof a successful connection test would have left for
 *  the exact config+secret (the test provider URL is refused by SSRF checks). */
async function seedEsignProof(config: Record<string, unknown>, secret: string = SECRET) {
  const key = integrationEncKeys(TEST_TOTP_ENC_KEY)?.[0];
  if (!key) throw new Error('test enc key');
  const proof = esignActivationProof(key, config, secret,
    Date.now() + ESIGN_ACTIVATION_PROOF_TTL_MS);
  await db.query("SET session_replication_role = 'replica'");
  try {
    await db.query(
      `INSERT INTO ext_integration_settings (kind, enabled, config) VALUES ('esign', false, $1::jsonb)
       ON CONFLICT (kind) DO UPDATE SET config = ext_integration_settings.config || $1::jsonb`,
      [JSON.stringify({ [ESIGN_ACTIVATION_PROOF_KEY]: proof })]);
  } finally {
    await db.query("SET session_replication_role = 'origin'");
  }
}

async function enableEsign(api: Awaited<ReturnType<typeof adminApi>>['api']) {
  await seedEsignProof({ provider: 'generic', base_url: 'https://127.0.0.1' });
  const saved = await api.call('put', '/settings/integrations/external/esign', {
    enabled: true, config: { provider: 'generic', base_url: 'https://127.0.0.1' },
    secret: SECRET, reason,
  });
  expect(saved.status).toBe(200);
}

/** Test-only provider send: no live provider exists in CI, so the sent state is seeded. */
async function seedSent(envelopeId: string, externalId: string) {
  await db.query("SET session_replication_role = 'replica'");
  try {
    await db.query(
      `UPDATE esign_envelopes SET status = 'sent', external_id = $2, sent_at = now(),
         expires_at = now() + interval '14 days',
         next_reminder_at = now() + interval '72 hours' WHERE id = $1`,
      [envelopeId, externalId]);
    await db.query(
      `UPDATE esign_signers SET status = 'active' WHERE envelope_id = $1
         AND (seq = 1 OR (SELECT routing_mode FROM esign_envelopes WHERE id = $1) = 'parallel')`,
      [envelopeId]);
  } finally {
    await db.query("SET session_replication_role = 'origin'");
  }
}

function callback(payload: Record<string, unknown>, opts: {
  secret?: string; delivery?: string; timestamp?: number;
} = {}) {
  const raw = JSON.stringify(payload);
  const req = request(app.getHttpServer()).post(`${API}/integrations/esign/callback`)
    .set('Content-Type', 'application/json');
  const signed = opts.timestamp === undefined ? raw : `${opts.timestamp}.${raw}`;
  req.set('X-Signature', createHmac('sha256', opts.secret ?? SECRET).update(signed).digest('hex'));
  if (opts.delivery) req.set('X-Idempotency-Key', opts.delivery);
  if (opts.timestamp !== undefined) req.set('X-Timestamp', String(opts.timestamp));
  return req.send(raw);
}

describe('e-sign engine vocabulary (12314, pure rules the database doors mirror)', () => {
  it('routing, signer states, requirements, assurance and scope kinds are the one vocabulary', () => {
    const routing: EsignRoutingMode[] = [...ESIGN_ROUTING_MODES];
    const states: EsignSignerState[] = [...ESIGN_SIGNER_STATES];
    const requirements: EsignRequirement[] = [...ESIGN_REQUIREMENTS];
    const assurance: EsignAssuranceLevel[] = [...ESIGN_ASSURANCE_LEVELS];
    const scopes: EsignScopeKind[] = [...ESIGN_SCOPE_KINDS];
    expect(routing).toEqual(['sequential', 'parallel']);
    expect(states).toEqual(['pending', 'active', 'signed', 'declined', 'expired', 'voided', 'not_required']);
    expect(requirements).toEqual(['mandatory', 'optional', 'conditional']);
    expect(assurance).toEqual([0, 1, 2, 3]);
    expect(scopes).toEqual(['global', 'party', 'project', 'document_type', 'role']);
  });
  it('quorum, active sequence and decline closing follow the routing mode', () => {
    const signers: EsignSignerProgress[] = [
      { seq: 1, status: 'signed' }, { seq: 2, status: 'active' }, { seq: 3, status: 'pending' }];
    expect(esignQuorumReached(signers, 1)).toBe(true);
    expect(esignQuorumReached(signers, 2)).toBe(false);
    expect(esignActiveSignerSeqs(signers, 'sequential')).toEqual([2]);
    expect(esignActiveSignerSeqs(
      [{ seq: 1, status: 'active' }, { seq: 2, status: 'active' }], 'parallel')).toEqual([1, 2]);
    expect(esignDeclineCloses(signers, 2, 'sequential')).toBe(true);
    expect(esignDeclineCloses(signers, 3, 'parallel')).toBe(false);
    expect(esignDeclineCloses(
      [{ seq: 1, status: 'declined' }, { seq: 2, status: 'pending' }], 2, 'parallel')).toBe(true);
  });
  it('journey stage and the digitally-signed claim stay fail-closed', () => {
    const stages: EsignJourneyStage[] = [
      esignJourneyStage('draft', 'pending'), esignJourneyStage('sent', 'pending'),
      esignJourneyStage('declined', 'pending'), esignJourneyStage('completed', 'pending'),
      esignJourneyStage('completed', 'landed')];
    expect(stages).toEqual(['raised', 'with_signers', 'returned', 'completed', 'landed']);
    const facts: EsignVerifyFacts = {
      valid: true, assuranceLevel: 2, documentSha256: 'a'.repeat(64),
      steeringDecisionSha256: 'a'.repeat(64), landingStatus: 'landed', pdfCryptoVerified: false };
    expect(esignDigitallySigned(facts)).toBe(true);
    expect(esignDigitallySigned({ ...facts, assuranceLevel: 1 })).toBe(false);
    expect(esignDigitallySigned({ ...facts, steeringDecisionSha256: 'b'.repeat(64) })).toBe(false);
    expect(esignDigitallySigned({ ...facts, assuranceLevel: 3 })).toBe(false);
    expect(esignDigitallySigned({ ...facts, assuranceLevel: 3, pdfCryptoVerified: true })).toBe(true);
  });
});

describe('e-sign envelope lifecycle (12314)', () => {
  it('sequential journey: forged/stale/out-of-order rejected, duplicate returned, quorum completes, void needs a second approver, late rejected', async () => {
    const { api } = await adminApi(app, db);
    await enableEsign(api);
    const created = await api.call('post', '/integrations/esign/envelopes', {
      subject: `Sequential ${TAG}`,
      document_ref: `record:contracts:${'11111111-1111-4111-8111-111111111111'}`,
      routing_mode: 'sequential', approval_level: 'contract-signing',
      signers: [
        { name: 'First', email: `first.${TAG}@example.test`, role: 'manager' },
        { name: 'Second', email: `second.${TAG}@example.test`, role: 'director' },
      ],
      reason,
    });
    expect(created.status).toBe(201);
    expect(created.body.routing_mode).toBe('sequential');
    expect(created.body.quorum).toBe(2);
    expect(created.body.signers).toHaveLength(2);
    const id = created.body.id as string;
    const externalId = `ext-seq-${TAG}`;
    await seedSent(id, externalId);

    const forged = await callback(
      { external_id: externalId, status: 'signer_signed', signer_email: `first.${TAG}@example.test` },
      { secret: 'wrong-secret-0123456789', delivery: `d-${TAG}-forged` });
    expect(forged.status).toBe(401);
    const stale = await callback(
      { external_id: externalId, status: 'signer_signed', signer_email: `first.${TAG}@example.test` },
      { delivery: `d-${TAG}-stale`, timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect(stale.status).toBe(401);
    const outOfOrder = await callback(
      { external_id: externalId, status: 'signer_signed', signer_email: `second.${TAG}@example.test` },
      { delivery: `d-${TAG}-ooo` });
    expect(outOfOrder.status).toBe(409);

    const first = await callback(
      { external_id: externalId, status: 'signer_signed', signer_email: `first.${TAG}@example.test` },
      { delivery: `d-${TAG}-1` });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('partially_signed');
    expect(first.body.signed_count).toBe(1);
    const duplicate = await callback(
      { external_id: externalId, status: 'signer_signed', signer_email: `first.${TAG}@example.test` },
      { delivery: `d-${TAG}-1` });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body.duplicate).toBe(true);
    expect(duplicate.body.signed_count).toBe(1);

    const done = await callback(
      { external_id: externalId, status: 'signer_signed', signer_email: `second.${TAG}@example.test`,
        certificate_ref: `cert-${TAG}` },
      { delivery: `d-${TAG}-2` });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.status).toBe('completed');
    expect(done.body.landing_status).toBe('not_applicable');

    const verified = await api.call('get', `/integrations/esign/envelopes/${id}/verify`);
    expect(verified.status).toBe(200);
    expect(verified.body.valid).toBe(true);
    expect(verified.body.approval.level).toBe('contract-signing');
    expect(verified.body.approval.approving_entity.signed_by).toHaveLength(2);
    expect(verified.body.approval.link).toContain(id);

    const events = await api.call('get', `/integrations/esign/envelopes/${id}/events`);
    expect(events.status).toBe(200);
    expect((events.body.items as unknown[]).length).toBeGreaterThanOrEqual(3);

    const voidAlone = await api.call('post', `/integrations/esign/envelopes/${id}/void`, { reason });
    expect(voidAlone.status).toBe(422);
    const second = await makeUser(db, { assigned: false });
    const voided = await api.call('post', `/integrations/esign/envelopes/${id}/void`,
      { reason, second_approver_id: second.id });
    expect(voided.status).toBe(201);
    expect(voided.body.status).toBe('voided');
    expect(voided.body.returned_at).toBeTruthy();

    const afterVoid = await api.call('get', `/integrations/esign/envelopes/${id}/verify`);
    expect(afterVoid.body.valid).toBe(false);
    const late = await callback(
      { external_id: externalId, status: 'completed' }, { delivery: `d-${TAG}-late` });
    expect(late.status).toBe(409);
  });

  it('parallel quorum, per-party adapter/policy: disabling the adapter blocks new work and never invalidates old evidence; supersede and sweep return the envelope', async () => {
    const { api } = await adminApi(app, db);
    await enableEsign(api);
    const party = `party-${TAG}`;
    const policy = await api.call('put', '/integrations/esign/policies', {
      scope_kind: 'party', scope_id: party, requirement: 'mandatory', assurance_level: 2,
      routing_mode: 'parallel', expiry_days: 7, reminder_interval_hours: 24, max_reminders: 2,
      approval_level: 'party-signing', reason,
    });
    expect(policy.status).toBe(200);
    const adapter = await api.call('put', '/integrations/esign/adapters', {
      scope_kind: 'party', scope_id: party, provider: 'generic', enabled: true,
      config: { base_url: 'https://127.0.0.1' }, reason,
    });
    expect(adapter.status).toBe(200);
    expect(JSON.stringify(adapter.body)).not.toContain(SECRET);

    const created = await api.call('post', '/integrations/esign/envelopes', {
      subject: `Parallel ${TAG}`, party_ref: party,
      document_ref: 'record:contracts:22222222-2222-4222-8222-222222222222',
      quorum: 2,
      signers: [
        { name: 'A', email: `pa.${TAG}@example.test` },
        { name: 'B', email: `pb.${TAG}@example.test` },
        { name: 'C', email: `pc.${TAG}@example.test` },
      ],
      reason,
    });
    expect(created.status).toBe(201);
    expect(created.body.approval_level).toBe('party-signing');
    const id = created.body.id as string;
    const externalId = `ext-par-${TAG}`;
    await seedSent(id, externalId);
    expect((await callback(
      { external_id: externalId, status: 'signer_signed', signer_email: `pa.${TAG}@example.test` },
      { delivery: `p-${TAG}-1` })).body.status).toBe('partially_signed');
    const done = await callback(
      { external_id: externalId, status: 'signer_signed', signer_email: `pc.${TAG}@example.test` },
      { delivery: `p-${TAG}-2` });
    expect(done.body.status).toBe('completed');
    expect(done.body.signed_count).toBe(2);

    const disabled = await api.call('put', '/integrations/esign/adapters', {
      scope_kind: 'party', scope_id: party, provider: 'generic', enabled: false,
      config: { base_url: 'https://127.0.0.1' }, reason,
    });
    expect(disabled.status).toBe(200);
    const verified = await api.call('get', `/integrations/esign/envelopes/${id}/verify`);
    expect(verified.body.valid).toBe(true);
    expect(verified.body.adapter_enabled).toBe(false);
    const blocked = await api.call('post', '/integrations/esign/envelopes', {
      subject: `Blocked ${TAG}`, party_ref: party,
      document_ref: 'record:contracts:22222222-2222-4222-8222-222222222222',
      signers: [{ name: 'A', email: `blocked.${TAG}@example.test` }], reason,
    });
    expect(blocked.status).toBe(403);

    const old = await api.call('post', '/integrations/esign/envelopes', {
      subject: `Replace me ${TAG}`,
      document_ref: 'record:contracts:33333333-3333-4333-8333-333333333333',
      signers: [{ name: 'A', email: `old.${TAG}@example.test` }], reason,
    });
    expect(old.status).toBe(201);
    const replaced = await api.call('post',
      `/integrations/esign/envelopes/${old.body.id}/supersede`, { reason });
    expect(replaced.status).toBe(201);
    expect(replaced.body.superseded.status).toBe('superseded');
    expect(replaced.body.envelope.supersedes_id).toBe(old.body.id);

    const freshId = replaced.body.envelope.id as string;
    await seedSent(freshId, `ext-fresh-${TAG}`);
    await db.query("SET session_replication_role = 'replica'");
    await db.query(
      "UPDATE esign_envelopes SET next_reminder_at = now() - interval '1 hour' WHERE id = $1",
      [freshId]);
    await db.query("SET session_replication_role = 'origin'");
    const swept = await api.call('post', '/integrations/esign/sweep', {});
    expect(swept.status).toBe(201);
    const reminders = swept.body.reminders as Record<string, unknown>[];
    expect(reminders.some((r) => r.id === freshId)).toBe(true);

    await db.query("SET session_replication_role = 'replica'");
    await db.query(
      "UPDATE esign_envelopes SET expires_at = now() - interval '1 hour' WHERE id = $1", [freshId]);
    await db.query("SET session_replication_role = 'origin'");
    const expiredSweep = await api.call('post', '/integrations/esign/sweep', {});
    expect(expiredSweep.body.expired).toBeGreaterThanOrEqual(1);
    const after = await api.call('get', `/integrations/esign/envelopes/${freshId}`);
    expect(after.body.status).toBe('expired');
    expect(after.body.returned_at).toBeTruthy();
  });

  it('steering decision binding: same fingerprint completes digitally signed for the '
    + 'steering register, tamper and duplicate negatives fail closed', async () => {
    const { api } = await adminApi(app, db);
    await enableEsign(api);
    const decisionId = randomUUID();
    const submissionId = randomUUID();
    const decisionSha = 'a'.repeat(64);
    const packSha = 'b'.repeat(64);
    const body = {
      subject: `Steering decision ${TAG}`,
      document_ref: `record:steering_decisions:${decisionId}`,
      document_sha256: decisionSha,
      steering_decision_id: decisionId, steering_submission_id: submissionId,
      steering_decision_sha256: decisionSha, steering_evidence_pack_sha256: packSha,
      quorum: 2, assurance_level: 2,
      signers: [
        { name: 'Chair', email: `chair.${TAG}@example.test`, role: 'chair' },
        { name: 'Member', email: `member.${TAG}@example.test`, role: 'member' },
      ],
      reason,
    };
    const created = await api.call('post', '/integrations/esign/envelopes', body);
    expect(created.status).toBe(201);
    expect(created.body.steering_decision_id).toBe(decisionId);
    expect(created.body.digitally_signed).toBe(false);
    expect(created.body.approval_owner).toBe('steering_committee_register');
    expect(created.body.trust_event.event_type).toBe('steering.decision.esign_raised');
    const id = created.body.id as string;

    // Duplicate raise for the same frozen version returns the same live envelope.
    const duplicateCreate = await api.call('post', '/integrations/esign/envelopes', body);
    expect(duplicateCreate.status).toBe(201);
    expect(duplicateCreate.body.id).toBe(id);
    // Same decision under a different fingerprint: tampered/new version, refused.
    const rebound = await api.call('post', '/integrations/esign/envelopes', {
      ...body, document_sha256: 'c'.repeat(64), steering_decision_sha256: 'c'.repeat(64),
    });
    expect(rebound.status).toBe(409);
    // Fingerprint mismatch inside one create is refused before any envelope exists.
    const mismatched = await api.call('post', '/integrations/esign/envelopes', {
      ...body, steering_decision_id: randomUUID(),
      document_ref: `record:steering_decisions:${randomUUID()}`,
      document_sha256: 'd'.repeat(64),
    });
    expect(mismatched.status).toBe(422);

    const externalId = `ext-steering-${TAG}`;
    await seedSent(id, externalId);
    // Tamper negative: callback echoing another fingerprint never signs this version.
    const tampered = await callback(
      { external_id: externalId, status: 'signer_signed',
        signer_email: `chair.${TAG}@example.test`, document_sha256: 'c'.repeat(64) },
      { delivery: `s-${TAG}-tamper` });
    expect(tampered.status).toBe(409);
    expect((await api.call('get', `/integrations/esign/envelopes/${id}`)).body.signed_count)
      .toBe(0);

    expect((await callback(
      { external_id: externalId, status: 'signer_signed',
        signer_email: `chair.${TAG}@example.test`, document_sha256: decisionSha },
      { delivery: `s-${TAG}-1` })).body.status).toBe('partially_signed');
    const beforeQuorum = await api.call('get', `/integrations/esign/envelopes/${id}/verify`);
    expect(beforeQuorum.body.valid).toBe(false);
    expect(beforeQuorum.body.digitally_signed).toBe(false);
    const done = await callback(
      { external_id: externalId, status: 'signer_signed',
        signer_email: `member.${TAG}@example.test`, document_sha256: decisionSha,
        certificate_ref: `steering-cert-${TAG}` },
      { delivery: `s-${TAG}-2` });
    expect(done.body.status).toBe('completed');
    // Duplicate completion delivery returns unchanged, no second effect.
    const duplicateDone = await callback(
      { external_id: externalId, status: 'signer_signed',
        signer_email: `member.${TAG}@example.test`, document_sha256: decisionSha,
        certificate_ref: `steering-cert-${TAG}` },
      { delivery: `s-${TAG}-2` });
    expect(duplicateDone.body.duplicate).toBe(true);

    const verified = await api.call('get', `/integrations/esign/envelopes/${id}/verify`);
    expect(verified.body.valid).toBe(true);
    expect(verified.body.digitally_signed).toBe(true);
    expect(verified.body.fingerprint_match).toBe(true);
    expect(verified.body.steering_decision_sha256).toBe(decisionSha);
    expect(verified.body.steering_evidence_pack_sha256).toBe(packSha);
    // Approval stays with the steering register; the envelope has no approval effect.
    expect(verified.body.approval.owner).toBe('steering_committee_register');
    expect(verified.body.approval.effect).toBe('none_envelope_only');
    expect(verified.body.trust_event.event_type).toBe('steering.decision.esign_completed');
    expect(verified.body.trust_event.approval_effect).toBe('none');

    // Assurance 3 without cryptographic PAdES verification: never digitally signed.
    const decision3 = randomUUID();
    const created3 = await api.call('post', '/integrations/esign/envelopes', {
      ...body, subject: `Steering assurance3 ${TAG}`,
      document_ref: `record:steering_decisions:${decision3}`,
      steering_decision_id: decision3, assurance_level: 3, quorum: 1,
      signers: [{ name: 'Chair', email: `chair3.${TAG}@example.test`, role: 'chair' }],
    });
    expect(created3.status).toBe(201);
    const external3 = `ext-steering3-${TAG}`;
    await seedSent(created3.body.id, external3);
    await callback(
      { external_id: external3, status: 'signer_signed',
        signer_email: `chair3.${TAG}@example.test`, document_sha256: decisionSha },
      { delivery: `s3-${TAG}-1` });
    const verified3 = await api.call(
      'get', `/integrations/esign/envelopes/${created3.body.id}/verify`);
    expect(verified3.body.valid).toBe(false);
    expect(verified3.body.digitally_signed).toBe(false);
    expect(verified3.body.reason).toContain('PAdES');
  });

  it('trust bridge: mandatory trust policy floors assurance, fails closed while trust is off, and completion/void write unified evidence', async () => {
    const { api } = await adminApi(app, db);
    // The trust core (trust_assurance_policies/trust_evidence_log) ships in
    // its own carrier; until it merges, the bridge is a guarded no-op in
    // production code and this integration case cannot seed its policy.
    const trust = await db.query(
      "SELECT to_regclass('public.trust_assurance_policies') AS t");
    if (!trust.rows[0].t) return;
    await enableEsign(api);
    const project = `bridge-${TAG}`;
    await db.query(
      `INSERT INTO trust_assurance_policies (project_key, requirement, assurance, reason)
       VALUES ($1, 'mandatory', 3, 'esign trust bridge test')`, [project]);
    const body = {
      subject: `Bridge ${TAG}`, project_ref: project,
      document_ref: `record:contracts:${randomUUID()}`,
      signers: [{ name: 'Signer', email: `bridge.${TAG}@example.test`, role: 'manager' }],
      reason,
    };
    try {
      // Trust not activated: a mandatory trust floor fails closed at creation.
      const refused = await api.call('post', '/integrations/esign/envelopes', body);
      expect(refused.status).toBe(409);
      await db.query("SET session_replication_role = 'replica'");
      await db.query(
        `UPDATE settings SET value = value || '{"enabled": true}'::jsonb
         WHERE key = 'trust.settings'`);
      await db.query("SET session_replication_role = 'origin'");
      const created = await api.call('post', '/integrations/esign/envelopes', body);
      expect(created.status).toBe(201);
      expect(created.body.assurance_level).toBe(3);
      expect(created.body.requirement).toBe('mandatory');
      expect(created.body.policy_snapshot.trust_policy.requirement).toBe('mandatory');
      expect(created.body.policy_snapshot.trust_policy.assurance).toBe(3);
      const id = created.body.id as string;
      const externalId = `ext-bridge-${TAG}`;
      await seedSent(id, externalId);
      const done = await callback(
        { external_id: externalId, status: 'signer_signed',
          signer_email: `bridge.${TAG}@example.test`, certificate_ref: `cert-bridge-${TAG}` },
        { delivery: `bridge-${TAG}-1` });
      expect(done.status).toBe(200);
      expect(done.body.status).toBe('completed');
      const signed = await db.query(
        `SELECT event_type, payload FROM trust_evidence_log
         WHERE payload->>'envelope_id' = $1 ORDER BY seq`, [id]);
      expect(signed.rows.map((r) => r.event_type)).toEqual(['signed']);
      expect(signed.rows[0].payload.assurance).toBe(3);
      const second = await makeUser(db, { assigned: false });
      const voided = await api.call('post', `/integrations/esign/envelopes/${id}/void`,
        { reason, second_approver_id: second.id });
      expect(voided.status).toBe(201);
      const after = await db.query(
        `SELECT event_type FROM trust_evidence_log
         WHERE payload->>'envelope_id' = $1 ORDER BY seq`, [id]);
      expect(after.rows.map((r) => r.event_type)).toEqual(['signed', 'voided']);
    } finally {
      await db.query("SET session_replication_role = 'replica'");
      await db.query(
        `UPDATE settings SET value = value || '{"enabled": false}'::jsonb
         WHERE key = 'trust.settings'`);
      await db.query("SET session_replication_role = 'origin'");
      await db.query('DELETE FROM trust_assurance_policies WHERE project_key = $1', [project]);
    }
  });
});
