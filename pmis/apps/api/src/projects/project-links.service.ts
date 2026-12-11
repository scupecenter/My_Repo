import { Body, Controller, Delete, Get, Injectable, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';

const code = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/);
const addBody = z.object({ register_key: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), record_id: z.string().uuid(), note: z.string().max(500).optional(), reason: z.string().min(1).max(500) });
const removeBody = z.object({ reason: z.string().min(1).max(500) });

/**
 * The multi-project layer (m205). A link binds one current register record
 * to one project BY PROJECT CODE (no projects table exists on main yet, so no
 * foreign key — it binds to projects.code once one exists). The door is the
 * register's own module right (edit to write, view to read), checked in the
 * database, so a link never widens what anyone may see; the service only
 * shapes the call and keeps the step-up method of the session.
 */
@Injectable()
export class ProjectLinksService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  /** GET /projects/{code}/register-links: the links of one project (only registers the caller may view). */
  async forProject(auth: AuthContext, projectCode: string) {
    await this.access.requireAnyModuleView(auth, ['registers']);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT project_register_links_json(${parse(code, projectCode)}) AS j`,
    );
    return r[0]!.j;
  }

  /** POST /projects/{code}/register-links: link one current record to the project. */
  async add(auth: AuthContext, projectCode: string, raw: unknown) {
    await this.stepUp.require(auth);
    const body = parse(addBody, raw);
    await this.db.tx.$executeRaw(
      Prisma.sql`SELECT project_register_link_add(${parse(code, projectCode)}, ${body.register_key}, ${body.record_id}::uuid, ${body.note ?? null}, ${body.reason})`,
    );
    return this.forProject(auth, projectCode);
  }

  /** DELETE /projects/{code}/register-links/{id}: unlink one record from the project. */
  async remove(auth: AuthContext, projectCode: string, id: string, raw: unknown) {
    await this.stepUp.require(auth);
    const body = parse(removeBody, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT project_register_link_remove(${parse(z.string().uuid(), id)}::uuid, ${body.reason}) AS j`,
    );
    return r[0]!.j;
  }

  /** GET /registers/{key}/records/{id}/projects: the projects one record is linked to (the record page shows it). */
  async forRecord(auth: AuthContext, registerKey: string, recordId: string) {
    await this.access.requireAnyModuleView(auth, ['registers']);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT record_projects_json(${parse(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), registerKey)}, ${parse(z.string().uuid(), recordId)}::uuid) AS j`,
    );
    return r[0]!.j;
  }
}
