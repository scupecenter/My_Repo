import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import {
  fieldEventAt, fieldEventCrewIds, fieldEventErrors, fieldEventSnagId,
  normalizeFieldCheckinSettings, type FieldEventKind,
} from './field-events.logic';

/**
 * GAP2-11 (migration 3404, contract 0.15.3404): the server door for the queued field events
 * (geofenced crew check-in, customer sign-off, field completion). The device queues the event
 * offline and sends it here on sync with its action id as Idempotency-Key; the rights and every
 * gate are re-checked at send time, exactly as with a queued snag report. The write itself is
 * the SECURITY DEFINER door field_event_record (actor, region, audit); this service validates.
 * Visibility follows the site: sites view in the site's region, otherwise 404.
 */
@Injectable()
export class FieldEventsService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async record(auth: AuthContext, siteId: string, raw: unknown): Promise<Record<string, unknown>> {
    const regions = await this.access.requireRegions('sites', 'view');
    if (!uuidSchema.safeParse(siteId).success) throw problems.notFound('The site does not exist or is not visible to you.');
    const body = (raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
    const kind = body.kind as FieldEventKind;
    const payload = body.payload;

    const sites = await this.db.tx.$queryRaw<{ latitude: number | null; longitude: number | null }[]>(Prisma.sql`
      SELECT s.latitude::float8 AS latitude, s.longitude::float8 AS longitude FROM sites s
      WHERE s.id = ${siteId}::uuid ${regions === null ? Prisma.empty : Prisma.sql`AND s.region_id = ANY(${regions}::int[])`}`);
    if (!sites[0]) throw problems.notFound('The site does not exist or is not visible to you.');

    const ui = await this.db.tx.$queryRaw<{ j: { sections?: Record<string, unknown> } }[]>`SELECT ui_features_json() AS j`;
    const settings = normalizeFieldCheckinSettings(ui[0]?.j?.sections?.field_checkin);
    const errors = fieldEventErrors(kind, payload, siteId, sites[0], settings);
    if (errors.length) throw problems.validation(errors);

    const crew = fieldEventCrewIds(kind, payload);
    if (crew.length) {
      if (crew.some((id) => !uuidSchema.safeParse(id).success)) {
        throw problems.validation([{ path: '/payload/crew_member_ids', code: 'invalid', message: 'Crew members are user ids.' }]);
      }
      const found = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`
        SELECT count(*)::int AS n FROM users WHERE id = ANY(${crew}::uuid[])`);
      if ((found[0]?.n ?? 0) !== crew.length) {
        throw problems.validation([{ path: '/payload/crew_member_ids', code: 'unknown_crew_member', message: 'A crew member does not exist.' }]);
      }
    }
    const snagId = fieldEventSnagId(kind, payload);
    if (snagId !== null) {
      if (!uuidSchema.safeParse(snagId).success) {
        throw problems.validation([{ path: '/payload/snag_id', code: 'invalid', message: 'A snag id.' }]);
      }
      const snags = await this.db.tx.$queryRaw<{ n: number }[]>(Prisma.sql`
        SELECT count(*)::int AS n FROM snags WHERE id = ${snagId}::uuid AND site_id = ${siteId}::uuid`);
      if ((snags[0]?.n ?? 0) !== 1) {
        throw problems.validation([{ path: '/payload/snag_id', code: 'snag_site_mismatch', message: 'The snag does not belong to this site.' }]);
      }
    }

    await this.db.tx.$executeRaw`SAVEPOINT field_event_call`;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`
        SELECT field_event_record(${siteId}::uuid, ${kind}::text, ${JSON.stringify(payload)}::jsonb,
          ${snagId}::uuid, ${fieldEventAt(kind, payload)}::timestamptz) AS r`);
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT field_event_call`;
      return rows[0]!.r;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT field_event_call`;
      throw p;
    }
  }
}
