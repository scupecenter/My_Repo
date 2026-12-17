import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, makeUser, startApp, superDb } from './helpers';

/**
 * E-sign envelope lifecycle (migration 12310, items 8/10/5): sequential/parallel routing,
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

async function enableEsign(api: Awaited<ReturnType<typeof adminApi>>['api']) {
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

describe('e-sign envelope lifecycle (12310)', () => {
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
    expect(done.status).toBe(200);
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
});
