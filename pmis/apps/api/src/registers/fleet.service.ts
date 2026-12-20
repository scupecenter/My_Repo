import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems, type FieldError } from '../common/problem';
import { oneParam } from '../common/query';
import { parse } from '../common/zod';
import { AccessService } from '../access/access.service';
import { StepUpService } from '../auth/step-up.service';
import { checkIfMatch } from '../common/etag';
import { RegistersService } from './registers.service';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const extendSchema = z.object({ to_date: day }).strict();
const topUpSchema = z.object({ requested_amount: z.number().min(0).max(1e9).optional(), period_to: day.optional() }).strict();
const tripSchema = z
  .object({
    site_id: z.string().uuid(),
    task_id: z.string().uuid().nullish(),
    engineer_user_ids: z.array(z.string().uuid()).min(1).max(20),
    from_date: day,
    to_date: day,
    vehicle: z.boolean(),
    advance: z.boolean(),
    letter: z.boolean().optional(),
    reason: z.enum(['installation', 'handover', 'inspection', 'warranty', 'surprise', 'theft', 'other']),
    note: z.string().max(500).nullish(),
  })
  .strict();

/**
 * Migration 0076 (contract 0.15.0): what the generic register endpoints lack for the Car Dispatcher and Financial Advances. The database decides every
 * rule (reservation overlap, link rule, readiness, amounts); the API checks the module and the region of the record first, through the registers service.
 */
@Injectable()
export class FleetService {
  constructor(private readonly registers: RegistersService, private readonly access: AccessService, private readonly stepUp: StepUpService) {}

  /** POST /registers/car_dispatcher/records/{id}/extend : a child booking (draft) that extends the booking after its end. */
  async extendBooking(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const body = parse(extendSchema, raw);
    await this.access.requireRegions('car_dispatcher', 'create');
    const parent = await this.registers.get(auth, 'car_dispatcher', id);
    checkIfMatch(ifMatch, parent.version as number);   // 428 missing, 412 stale: the booking read is the one extended
    await this.stepUp.require(auth);                    // a booking extension commits vehicle days: same step-up as the warehouse and register voids
    const nid = await this.registers.call<string>(auth, Prisma.sql`SELECT fleet_extend_booking(${id}::uuid, ${body.to_date}::date) AS r`);
    return this.registers.get(auth, 'car_dispatcher', nid);
  }

  /** POST /registers/financial_advances/records/{id}/top-up : a child advance (draft), a top-up and/or an extension of the period. */
  async topUp(auth: AuthContext, id: string, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const body = parse(topUpSchema, raw);
    await this.access.requireRegions('financial_advances', 'create');
    const parent = await this.registers.get(auth, 'financial_advances', id);
    checkIfMatch(ifMatch, parent.version as number);   // 428 missing, 412 stale: the advance read is the one topped up
    await this.stepUp.require(auth);                    // a top-up asks for money: step-up like every financial action
    const nid = await this.registers.call<string>(auth, Prisma.sql`SELECT fin_top_up(${id}::uuid, ${body.requested_amount ?? 0}::numeric, ${body.period_to ?? null}::date) AS r`);
    return this.registers.get(auth, 'financial_advances', nid);
  }

  /**
   * POST /field-trips (0.15.803, migration 0824): a vehicle and/or advance request from any plan step or visit. The matrix decides who may request
   * (the task's data-entry holder when a task is the origin; the region's Daily Plan entry holder otherwise) inside field_trip_request(); the API
   * only validates the shape. A field trip asks for vehicle days and money: same step-up as extend/top-up.
   */
  async requestTrip(auth: AuthContext, raw: unknown): Promise<unknown> {
    const body = parse(tripSchema, raw);
    if (!body.vehicle && !body.advance && !body.letter)
      throw problems.validation([{ path: '/vehicle', code: 'invalid', message: 'Ask for a vehicle, an advance, an assignment letter, or any of them.' }]);
    await this.stepUp.require(auth);
    return this.registers.call<unknown>(auth, Prisma.sql`
      SELECT field_trip_request(${body.site_id}::uuid, ${body.task_id ?? null}::uuid, ${body.engineer_user_ids}::uuid[], ${body.from_date}::date, ${body.to_date}::date,
        ${body.vehicle}::boolean, ${body.advance}::boolean, ${body.letter ?? false}::boolean, ${body.reason}::text, ${body.note ?? null}::text) AS r`);
  }

  /** GET /field-trips/open?site_id=&engineer_user_id= : what is already open for one engineer at one site (the extend-instead prompt, 0.15.803). */
  async tripOpen(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    const site = oneParam(q, 'site_id');
    const engineer = oneParam(q, 'engineer_user_id');
    const errs: FieldError[] = [];
    if (!site || !z.string().uuid().safeParse(site).success) errs.push({ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' });
    if (!engineer || !z.string().uuid().safeParse(engineer).success) errs.push({ path: '/engineer_user_id', code: 'invalid', message: 'engineer_user_id is a uuid.' });
    if (errs.length) throw problems.validation(errs);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`
      SELECT coalesce((SELECT jsonb_agg(row_to_json(x)) FROM field_trip_open(${site}::uuid, ${engineer}::uuid) x), '[]'::jsonb) AS r`);
    return { items };
  }

  /** GET /field-trips/status?site_id= : the plan-row request dots - one status per request kind of the site (0.15.803). */
  async tripStatus(auth: AuthContext, q: Record<string, unknown>): Promise<unknown> {
    const site = oneParam(q, 'site_id');
    if (!site || !z.string().uuid().safeParse(site).success)
      throw problems.validation([{ path: '/site_id', code: 'invalid', message: 'site_id is a uuid.' }]);
    return this.registers.call<unknown>(auth, Prisma.sql`SELECT field_trip_status(${site}::uuid) AS r`);
  }

  /** POST /field-trips/escalate : the assigned engineer or the requester escalates a waiting request one level up (the matrix), with an optional
   * note and an optional extra recipient (0.15.803). */
  async escalateTrip(auth: AuthContext, body: unknown): Promise<unknown> {
    const parsed = z.object({ record_id: z.string().uuid(), note: z.string().max(2000).optional(), recipient_user_id: z.string().uuid().optional() }).safeParse(body);
    if (!parsed.success) throw problems.validation([{ path: '/record_id', code: 'invalid', message: 'record_id is a uuid; note and recipient_user_id are optional.' }]);
    return this.registers.call<unknown>(auth, Prisma.sql`
      SELECT field_trip_escalate(${parsed.data.record_id}::uuid, ${parsed.data.note ?? null}::text, ${parsed.data.recipient_user_id ?? null}::uuid) AS r`);
  }

  /** GET /fleet/availability?from=&to=&home_region=&vehicle_type=&exclude_booking_id= : the bookable vehicles that are free in the range. */
  async availability(auth: AuthContext, q: Record<string, unknown>): Promise<{ items: unknown[] }> {
    await this.access.requireRegions('car_dispatcher', 'view');
    const from = oneParam(q, 'from');
    const to = oneParam(q, 'to');
    const errs: FieldError[] = [];
    if (!from || !day.safeParse(from).success) errs.push({ path: '/from', code: 'invalid', message: 'from is a date (YYYY-MM-DD).' });
    if (!to || !day.safeParse(to).success) errs.push({ path: '/to', code: 'invalid', message: 'to is a date (YYYY-MM-DD).' });
    if (errs.length) throw problems.validation(errs);
    const items = await this.registers.call<unknown[]>(auth, Prisma.sql`
      SELECT fleet_availability(${from}::date, ${to}::date, ${oneParam(q, 'home_region') ?? null}::text, ${oneParam(q, 'vehicle_type') ?? null}::text,
        ${oneParam(q, 'exclude_booking_id') ?? null}::uuid) AS r`);
    return { items };
  }

  /** GET /fleet/pmo-report?from=&to= : PMO-central fleet report - allocation by project, utilisation, overdue returns (12429). */
  async pmoReport(auth: AuthContext, q: Record<string, unknown>): Promise<unknown> {
    await this.access.requireRegions('car_dispatcher', 'view');
    const from = oneParam(q, 'from');
    const to = oneParam(q, 'to');
    const errs: FieldError[] = [];
    if (from && !day.safeParse(from).success) errs.push({ path: '/from', code: 'invalid', message: 'from is a date (YYYY-MM-DD).' });
    if (to && !day.safeParse(to).success) errs.push({ path: '/to', code: 'invalid', message: 'to is a date (YYYY-MM-DD).' });
    if (errs.length) throw problems.validation(errs);
    return this.registers.call<unknown>(auth, Prisma.sql`
      SELECT fleet_pmo_report(${from ?? null}::date, ${to ?? null}::date) AS r`);
  }

  /** GET /field-trips/assignment-hub : Assignment Hub inbox, counters, next owners and hub relations (12432). */
  async pmoAssignmentHub(auth: AuthContext, q: Record<string, unknown>): Promise<unknown> {
    const body = parse(z.object({
      state: z.enum(['requested', 'drafting', 'ready', 'issued', 'uploaded', 'closed']).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
    }).strict(), q);
    return this.registers.call<unknown>(auth, Prisma.sql`
      SELECT pmo_assignment_hub(${body.state ?? null}::text, ${body.limit ?? null}::integer) AS r`);
  }

  /** GET /field-trips/assignment/{id} : the PMO assignment state, settings and eligible executors (12431). */
  async pmoAssignment(auth: AuthContext, id: string): Promise<unknown> {
    if (!z.string().uuid().safeParse(id).success)
      throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    return this.registers.call<unknown>(auth, Prisma.sql`
      SELECT pmo_assignment_json(${id}::uuid) || pmo_assignment_link_json(${id}::uuid) AS r`);
  }

  /** POST /field-trips/assignment/{id}/choose-executor : PMO chooses the executor from its agreed positions (12431). */
  async pmoAssignmentChoose(auth: AuthContext, id: string, raw: unknown): Promise<unknown> {
    if (!z.string().uuid().safeParse(id).success)
      throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    const body = parse(z.object({ executor_user_id: z.string().uuid(), position_code: z.string().min(1).max(64) }).strict(), raw);
    return this.registers.call<unknown>(auth, Prisma.sql`
      SELECT pmo_assignment_choose_executor(${id}::uuid, ${body.executor_user_id}::uuid, ${body.position_code}::text) AS r`);
  }

  /** POST /field-trips/assignment/{id}/draft : the chosen executor drafts inside the system (12431). */
  async pmoAssignmentDraft(auth: AuthContext, id: string, raw: unknown): Promise<unknown> {
    if (!z.string().uuid().safeParse(id).success)
      throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    const body = parse(z.object({ draft_text: z.string().min(1).max(10000) }).strict(), raw);
    return this.registers.call<unknown>(auth, Prisma.sql`
      SELECT pmo_assignment_save_draft(${id}::uuid, ${body.draft_text}::text) AS r`);
  }

  /** POST /field-trips/assignment/{id}/issue : PMO issues and uploads the assignment in the system (12431). Step-up. */
  async pmoAssignmentIssue(auth: AuthContext, id: string): Promise<unknown> {
    if (!z.string().uuid().safeParse(id).success)
      throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    await this.stepUp.require(auth);
    return this.registers.call<unknown>(auth, Prisma.sql`SELECT pmo_assignment_issue(${id}::uuid) AS r`);
  }

  /** POST /field-trips/assignment/{id}/close : PMO closes the request after issue and the uploaded copy (12431). Step-up. */
  async pmoAssignmentClose(auth: AuthContext, id: string): Promise<unknown> {
    if (!z.string().uuid().safeParse(id).success)
      throw problems.validation([{ path: '/id', code: 'invalid', message: 'id is a uuid.' }]);
    await this.stepUp.require(auth);
    return this.registers.call<unknown>(auth, Prisma.sql`SELECT pmo_assignment_close(${id}::uuid) AS r`);
  }

  /** POST /field-trips/assignment-link/{request_id} : PMO links the unified assignment
   * request to the one Assignment Hub record, idempotently (12528). Step-up. */
  async pmoAssignmentLink(auth: AuthContext, requestId: string): Promise<unknown> {
    if (!z.string().uuid().safeParse(requestId).success)
      throw problems.validation([{ path: '/request_id', code: 'invalid', message: 'request_id is a uuid.' }]);
    await this.stepUp.require(auth);
    return this.registers.call<unknown>(auth, Prisma.sql`SELECT pmo_assignment_link_door(${requestId}::uuid) AS r`);
  }

  /** GET /registers/procurement/records/{id}/readiness : the derived readiness of the assignment, with the bookings and advances it waits for. */
  async readiness(auth: AuthContext, id: string): Promise<unknown> {
    const rec = await this.registers.get(auth, 'procurement', id);
    return this.registers.call<unknown>(auth, Prisma.sql`SELECT fleet_readiness(${rec.entity_id as string}::uuid) AS r`);
  }
}
