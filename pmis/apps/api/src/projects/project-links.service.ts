import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { Prisma } from '../generated/prisma/client';

const projectIdSchema = z.string().uuid();
const addBody = z.object({ register_key: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), record_id: z.string().uuid(), note: z.string().max(500).optional(), reason: z.string().min(1).max(500) });
const removeBody = z.object({ reason: z.string().min(1).max(500) });

/**
 * The multi-project layer (m205). A link binds one current register record
 * entity to one project BY PROJECT IDENTITY (projects.id, migration 9643;
 * the project code is display only). The door is the register's own module
 * right (edit to write, view to read) plus project membership, checked in
 * the database, so a link never widens what anyone may see; the service
 * only shapes the call and keeps the step-up method of the session.
 */
@Injectable()
export class ProjectLinksService {
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  /** GET /projects/{projectId}/register-links: the links of one project (only registers the caller may view). */
  async forProject(auth: AuthContext, projectId: string) {
    await this.access.requireAnyModuleView(auth, ['registers']);
    return this.door.doorJ(Prisma.sql`SELECT project_register_links_json(${parse(projectIdSchema, projectId)}::uuid) AS j`);
  }

  /** GET /projects/{projectId}/register-links/page?cursor=&limit=: cursor page (item 6), same visibility door. */
  async pageForProject(auth: AuthContext, projectId: string, cursor: string | undefined, limit: string | undefined) {
    await this.access.requireAnyModuleView(auth, ['registers']);
    const cur = cursor === undefined || cursor === '' ? null : parse(z.string().regex(/^[a-z][a-z0-9_]{0,63}:[0-9a-f-]{36}$/), cursor);
    const lim = limit === undefined ? 50 : parse(z.coerce.number().int().min(1).max(200), limit);
    return this.door.doorJ(Prisma.sql`SELECT project_register_links_page(${parse(projectIdSchema, projectId)}::uuid, ${cur}::text, ${lim}::int) AS j`);
  }

  /** POST /projects/{projectId}/register-links: link one current record to the project. */
  async add(auth: AuthContext, projectId: string, raw: unknown) {
    await this.stepUp.require(auth);
    const body = parse(addBody, raw);
    await this.door.execute(
      Prisma.sql`SELECT project_register_link_add(${parse(projectIdSchema, projectId)}::uuid, ${body.register_key}, ${body.record_id}::uuid, ${body.note ?? null}, ${body.reason})`,
    );
    return this.forProject(auth, projectId);
  }

  /** DELETE /projects/{projectId}/register-links/{linkId}: unlink one record from the project (the link must belong to that project). */
  async remove(auth: AuthContext, projectId: string, linkId: string, raw: unknown) {
    await this.stepUp.require(auth);
    const body = parse(removeBody, raw);
    return this.door.doorJ(Prisma.sql`SELECT project_register_link_remove(${parse(projectIdSchema, projectId)}::uuid, ${parse(z.string().uuid(), linkId)}::uuid, ${body.reason}) AS j`);
  }

  /** GET /registers/{key}/records/{id}/projects: the projects one record is linked to (the record page shows it). */
  async forRecord(auth: AuthContext, registerKey: string, recordId: string) {
    await this.access.requireAnyModuleView(auth, ['registers']);
    return this.door.doorJ(Prisma.sql`SELECT record_projects_json(${parse(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), registerKey)}, ${parse(z.string().uuid(), recordId)}::uuid) AS j`);
  }
}
