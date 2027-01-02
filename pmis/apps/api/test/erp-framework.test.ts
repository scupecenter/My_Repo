import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ERP_FRAMEWORK, ERP_NATIVE_PROTOCOLS, ERP_REPORT_SOURCE, erpDlqCanResend, erpLocalApplyFromConfig,
  erpMobileSummary, erpNativeHeaders, erpOAuthFromConfig, erpOAuthTokenRequest, erpOAuthTokenUsable,
  erpOdooAuthenticateBody, erpOdooCredentials, erpOdooReadBody, erpOutboxRegister,
  erpQuickBooksQuery, erpRelationDescriptors,
  parseErpOAuthSecret, parseErpOAuthToken,
} from '../src/erp-sync/erp-sync.framework';
import { erpEntityConfigsFromConfig } from '../src/erp-sync/erp-sync.entities';
import { erpAuthFromConfig, erpAuthHeaders } from '../src/common/erp-providers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021533_erp_central_framework', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021533_erp_central_framework.sql'), 'utf8');
const svc = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');
const ctl = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.controller.ts'), 'utf8');

describe('erp central framework + OAuth + native protocols + DLQ/outbox/local/mobile/report/relations (#3336)', () => {
  it('19 central frame: one connector, one link, outbox register prefix', () => {
    expect(ERP_FRAMEWORK.connector_kind).toBe('erp');
    expect(ERP_FRAMEWORK.link_code).toBe('erp-sync');
    expect(erpOutboxRegister('invoices')).toBe('erp:invoices');
    expect(mig).toBe(mirror);
    expect(mig).toContain("'erp-sync'");
    expect(mig).toContain('erp_framework_json');
    expect(mig).toContain('integration_connectors');
    expect(mig).not.toMatch(/CREATE TABLE/);
    expect(mig).not.toMatch(/CREATE TRIGGER/);
  });

  it('20 inbound local entities: off by default, admin-mapped draft/conflict only', () => {
    expect(erpLocalApplyFromConfig(null).mode).toBe('off');
    expect(erpLocalApplyFromConfig({ local_apply: 'draft' }).mode).toBe('off');
    const cfg = erpLocalApplyFromConfig({
      local_apply: 'draft', local_register: 'invoices', local_record_type: 'invoice',
      local_match_field: 'erp_ref', local_field_map: { amount: 'amount', tax: 'custom:tax_code', bad: '__proto__' },
    });
    expect(cfg).toMatchObject({ mode: 'draft', register: 'invoices', matchField: 'erp_ref' });
    expect(cfg.fieldMap).toEqual({ amount: 'amount', tax: 'custom:tax_code' });
    const entities = erpEntityConfigsFromConfig({
      erp_entity_mappings: [{ entity: 'invoices', enabled: true, local_apply: 'conflict', local_register: 'invoices' }],
    });
    expect(entities.find((e) => e.entity === 'invoices')!.local.mode).toBe('conflict');
    expect(entities.filter((e) => e.entity !== 'invoices').every((e) => e.local.mode === 'off')).toBe(true);
    expect(mig).toContain('erp_local_apply');
    expect(mig).toContain('fa_new_draft');
    expect(mig).toContain('integration_conflict_add');
  });

  it('21+22 native protocols and OAuth2 client-credentials/refresh', () => {
    expect(ERP_NATIVE_PROTOCOLS.sap.protocol).toBe('sap_odata_v4');
    expect(ERP_NATIVE_PROTOCOLS.odoo.bodyKind).toBe('odoo_jsonrpc');
    expect(erpNativeHeaders('sap', '100')['sap-client']).toBe('100');
    expect(erpNativeHeaders('xero', 'tenant-1')['xero-tenant-id']).toBe('tenant-1');
    // Real Odoo external API: common.authenticate (db, user, password) -> uid,
    // then object.execute_kw(db, uid, password, model, method, args, kwargs).
    const creds = erpOdooCredentials(
      { odoo_database: 'prod', odoo_username: 'sync@x.ly' }, 'api-key-1', 'api_key')!;
    expect(creds).toEqual({ database: 'prod', username: 'sync@x.ly', password: 'api-key-1' });
    expect(erpOdooCredentials({ odoo_database: 'prod' }, 'user:pw', 'basic'))
      .toEqual({ database: 'prod', username: 'user', password: 'pw' });
    expect(erpOdooCredentials({}, 'api-key-1', 'api_key')).toBeNull();
    expect(erpOdooCredentials({ odoo_database: 'prod', odoo_username: 'u' }, 'tok', 'oauth2_client_credentials')).toBeNull();
    const auth = JSON.parse(erpOdooAuthenticateBody(creds)) as
      { params: { service: string; method: string; args: unknown[] } };
    expect(auth.params).toEqual({ service: 'common', method: 'authenticate',
      args: ['prod', 'sync@x.ly', 'api-key-1', {}] });
    const session = { ...creds, uid: 7 };
    const odoo = JSON.parse(erpOdooReadBody(session, 'invoices', ['name', 'amount_total', 'bad-field'], 50, 100)) as
      { params: { service: string; method: string; args: unknown[] } };
    expect(odoo.params.service).toBe('object');
    expect(odoo.params.method).toBe('execute_kw');
    expect(odoo.params.args).toEqual(['prod', 7, 'api-key-1', 'account.move', 'search_read',
      [[]], { fields: ['name', 'amount_total'], limit: 50, offset: 100 }]);
    expect(erpQuickBooksQuery('invoices', 100, 0)).toContain('FROM Invoice STARTPOSITION 1 MAXRESULTS 100');

    const cfg = erpOAuthFromConfig({
      auth_type: 'oauth2_refresh_token', oauth_token_url: 'https://erp.example/oauth/token',
      oauth_scope: 'erp.read erp.write', oauth_client_id: 'client-1',
    })!;
    expect(cfg.grant).toBe('refresh_token');
    expect(erpOAuthFromConfig({ auth_type: 'bearer' })).toBeNull();
    expect(erpOAuthFromConfig({ auth_type: 'oauth2_client_credentials', oauth_token_url: 'http://x.example/t' })!.tokenUrl).toBeNull();
    const secret = parseErpOAuthSecret('{"client_secret":"s3cret","refresh_token":"r1"}');
    const req = erpOAuthTokenRequest(cfg, secret)!;
    expect(req.body).toContain('grant_type=refresh_token');
    expect(req.body).toContain('refresh_token=r1');
    expect(req.headers.authorization).toMatch(/^Basic /);
    expect(req.body).not.toContain('s3cret');
    const token = parseErpOAuthToken({ access_token: 'tok', expires_in: 3600 }, 1_000_000)!;
    expect(token.accessToken).toBe('tok');
    expect(erpOAuthTokenUsable(token, 1_000_000)).toBe(true);
    expect(erpOAuthTokenUsable(token, token.expiresAtMs + 1)).toBe(false);
    expect(parseErpOAuthToken({ error: 'invalid_client' }, 0)).toBeNull();
    expect(erpAuthFromConfig({ auth_type: 'oauth2_client_credentials' }).type).toBe('oauth2_client_credentials');
    expect(erpAuthHeaders({ type: 'oauth2_client_credentials', header: 'X-Api-Key', prefix: null }, 'tok'))
      .toEqual({ authorization: 'Bearer tok' });
    expect(svc).toContain('presentedSecret');
    expect(svc).toContain('erpOdooReadBody');
    expect(svc).toContain('erpQuickBooksQuery');
  });

  it('31 DLQ resend + outbox enqueue are central and capped', () => {
    expect(erpDlqCanResend('failed', 0)).toBe(true);
    expect(erpDlqCanResend('failed', 10)).toBe(false);
    expect(erpDlqCanResend('sent', 0)).toBe(false);
    expect(mig).toContain('erp_dlq_json');
    expect(mig).toContain('erp_dlq_claim_resend');
    expect(mig).toContain('erp_outbox_enqueue');
    expect(mig).toContain('integration_outbox_enabled()');
    expect(svc).toContain('resendDelivery');
    // a claimed letter never sticks queued, and resend needs an enabled, test-gated connection
    expect(svc).toContain('never stick queued');
    expect(svc).toContain('ERP integration is off');
    // partial pagination fails closed; OAuth refresh rotation is kept in memory
    expect(svc).toContain('a partial page set is never applied');
    expect(svc).toContain('oauthRefreshToken');
    // delete removes the central registration; conflicts are not re-queued per run
    expect(mig).toContain('erp_connection_delete');
    expect(mig).toContain("c.state = 'open'");
    expect(svc).toContain('enqueueOutbox');
    expect(ctl).toContain('deliveries/:id/resend');
  });

  it('47 Mobile/Report/relations surfaces are counts and links only', () => {
    expect(ERP_REPORT_SOURCE.key).toBe('erp_sync_overview');
    const summary = erpMobileSummary({
      enabled: true, provider: 'sap', items: 12,
      entities: [{ entity: 'invoices', count: 3 }, { entity: 'vendors', count: 2 }],
      deadLetters: 1, outboxPending: 4,
    });
    expect(summary).toMatchObject({ kind: 'erp', items: 12, entity_records: 5, dead_letters: 1, outbox_pending: 4 });
    const rel = erpRelationDescriptors(erpEntityConfigsFromConfig({
      erp_entity_mappings: [{ entity: 'vendors', local_apply: 'draft', local_register: 'contractors' }],
    }));
    expect(rel.find((r) => r.entity === 'vendors')).toMatchObject({
      local_register: 'contractors', relation: 'erp_record_to_local_record',
    });
    expect(rel.find((r) => r.entity === 'assets')!.relation).toBe('erp_record_mirror_only');
    expect(mig).toContain('erp_mobile_summary_json');
    expect(mig).toContain('erp_report_json');
    expect(mig).toContain('erp_relations_json');
    for (const route of ['framework', 'deliveries', 'report', 'mobile-summary', 'relations']) {
      expect(ctl).toContain(`"${route}"`);
    }
  });
});

import { erpOdooWriteBody, erpNetSuiteSuiteQl, erpNetSuiteUpsertPath, erpNetSuiteWriteBody, erpEdiChannel } from "../src/erp-sync/erp-sync.framework";
import { ERP_PROVIDER_PRESETS } from "../src/common/erp-providers";
describe("erp audit completion", () => {
  it("every provider preset maps quantity (and unit where native)", () => {
    for (const p of Object.values(ERP_PROVIDER_PRESETS)) {
      expect(p.mapping.quantity_on_hand).toBeTruthy();
      expect(p.mapping.item_code).toBeTruthy();
    }
  });
  it("odoo write/create/unlink and netsuite suiteql/record upsert are native", () => {
    const session = { database: "prod", username: "u", password: "pw", uid: 7 };
    const create = JSON.parse(erpOdooWriteBody(session, "items", "create", { name: "x" }));
    expect(create.params.service).toBe("object");
    expect(create.params.method).toBe("execute_kw");
    expect(create.params.args).toEqual(["prod", 7, "pw", "product.product", "create", [{ name: "x" }], {}]);
    const unlink = JSON.parse(erpOdooWriteBody(session, "items", "unlink", {}, [3]));
    expect(unlink.params.args).toEqual(["prod", 7, "pw", "product.product", "unlink", [[3]], {}]);
    expect(erpNetSuiteSuiteQl("items", 100, 0).q).toContain("FROM item");
    // SuiteTalk write side: upsert by externalId on the record API.
    expect(erpNetSuiteUpsertPath("items", "IT 1"))
      .toBe("/services/rest/record/v1/inventoryItem/eid:IT%201");
    expect(erpNetSuiteUpsertPath("invoices", "INV-1"))
      .toBe("/services/rest/record/v1/vendorBill/eid:INV-1");
    expect(JSON.parse(erpNetSuiteWriteBody("IT-1", { itemId: "IT-1", displayName: "Steel", bad: null })))
      .toEqual({ externalId: "IT-1", itemId: "IT-1", displayName: "Steel" });
  });
  it("x12 is its own edi channel", () => {
    expect(erpEdiChannel("x12")?.contentType).toBe("application/edi-x12");
    expect(erpEdiChannel("edifact")?.segmentSeparator).toBe("'");
  });
});

describe('erp audit wave: native write/read wiring, caps, one outbox', () => {
  it('odoo create/write/unlink and netsuite suiteql have production callers in the sync service', () => {
    expect(svc).toContain('erpOdooWriteBody(');
    expect(svc).toContain('erpOdooAuthenticateBody(');
    expect(svc).toContain('odooSession(');
    expect(svc).toContain('erpNetSuiteSuiteQl(');
    expect(svc).toContain('pushNetSuite(');
    expect(svc).toContain('erpNetSuiteUpsertPath(');
    expect(svc).toContain('"unlink"');
    expect(svc).toContain('deletePropagation');
  });
  it('no remaining 500 caps on records/relations/dlq doors', () => {
    expect(svc).not.toContain('erp_entity_records_json(${entity ?? null}::text, 500::int)');
    expect(svc).not.toContain('erp_relations_json(500::int)');
    expect(svc).not.toContain('erp_dlq_json(200::int)');
    const ext = readFileSync(join(__dirname, '..', 'src', 'integrations', 'external-integrations.service.ts'), 'utf8');
    expect(ext).not.toContain('max_items_per_run: z.number().int().min(1).max(500)');
  });
  it('999506 counters/delete read automation_event_outbox only, records/relations uncapped', () => {
    const mig2 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021536_erp_outbox_uncapped', 'migration.sql'), 'utf8');
    const mirror2 = readFileSync(join(root, 'db', 'sql', '202701021536_erp_outbox_uncapped.sql'), 'utf8');
    expect(mig2).toBe(mirror2);
    expect(mig2).toContain("FROM public.automation_event_outbox");
    expect(mig2).toContain("source = 'erp'");
    // ERP rows are moved out of the parallel queue; no ERP counter reads it.
    expect(mig2).not.toMatch(/count\(\*\) INTO v_outbox FROM public\.integration_outbox/);
    expect(mig2).toContain('erp_entity_records_json');
    expect(mig2).toContain('erp_relations_json');
  });
});

describe('one outbox: non-ERP integration queue unified (9999991)', () => {
  it('9999991 moves every non-ERP user to automation_event_outbox and drops the parallel table', () => {
    const mig3 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021537_integration_outbox_one_queue', 'migration.sql'), 'utf8');
    const mirror3 = readFileSync(join(root, 'db', 'sql', '202701021537_integration_outbox_one_queue.sql'), 'utf8');
    expect(mig3).toBe(mirror3);
    expect(mig3).toContain('DROP TABLE IF EXISTS public.integration_outbox');
    expect(mig3).toContain("source = 'integration'");
    // every writer/reader/counter door restated on the one outbox
    for (const door of [
      'integration_outbox_enqueue', 'integration_outbox_claim', 'integration_outbox_done',
      'integration_outbox_fail', 'integration_outbox_since', 'integration_outbox_purge',
      'integration_deadletter_json', 'admin_integration_outbox_requeue',
      'integration_outbound_build', 'integration_outbound_fanout',
      'integration_rollback_preview', 'admin_integration_rollback',
      'share_link_outbox', 'teams_decision_event',
    ]) expect(mig3).toContain(`FUNCTION public.${door}`);
    // deliveries rebound to the automation seq by FK, rows migrated first
    expect(mig3).toContain('integration_deliveries_outbox_fk');
    expect(mig3).toContain('REFERENCES public.automation_event_outbox (seq)');
    expect(mig3).toContain("a.subject ->> 'legacy_id'");
    // the automation drain never consumes integration/ERP rows
    expect(mig3).toContain("x.source NOT IN ('integration', 'erp')");
    // no door body reads or writes the parallel table after the move:
    // the only legacy-table references are the guarded row copy, the
    // reset-plan patch and the DROP itself.
    const legacyRefs = mig3.split('\n').filter((l) => /FROM public\.integration_outbox|INTO public\.integration_outbox|UPDATE public\.integration_outbox|DELETE FROM public\.integration_outbox/.test(l));
    expect(legacyRefs).toHaveLength(2);
    expect(legacyRefs.every((l) => l.includes('FROM public.integration_outbox o WHERE'))).toBe(true);
  });
  it('999504/999506 ERP enqueue uses a real subject_key and occurred_at', () => {
    for (const name of ['202701021534_erp_audit_completion', '202701021536_erp_outbox_uncapped']) {
      const m = readFileSync(join(__dirname, '..', 'prisma', 'migrations', name, 'migration.sql'), 'utf8');
      const mir = readFileSync(join(root, 'db', 'sql', `${name}.sql`), 'utf8');
      expect(m).toBe(mir);
      expect(m).not.toContain("automation_event_subject_key('erp'");
      expect(m).not.toContain('o.created_at');
      expect(m).toContain('o.occurred_at');
    }
  });
});
