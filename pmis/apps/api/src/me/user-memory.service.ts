import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { mapDbError } from "../common/db-errors";
import { parse } from "../common/zod";
import { DbService } from "../db/db.service";
import { memoryImportSchema, memoryKindSchema, memorySaveSchema } from "./user-memory.schema";

type Mem = Record<string, unknown>;

/**
 * UX-13 phase 3 (contract 0.15.1402, migration 1402): the caller's own record memory (pinned, recent and seen records) and the recent filters of each
 * list screen. Personal: any signed-in user, own rows only (row level security). No grant, role or permission change.
 */
@Injectable()
export class UserMemoryService {
  constructor(private readonly db: DbService) {}

  private async run<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]?.r as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  async list() {
    return { data: await this.run<Mem>(Prisma.sql`SELECT my_memory() AS r`) };
  }

  async save(kind: string, raw: unknown) {
    const k = parse(memoryKindSchema, kind);
    const b = parse(memorySaveSchema, raw);
    return this.run<{ kind: string; data: unknown }>(Prisma.sql`SELECT my_memory_save(${k}::text, ${JSON.stringify(b.data)}::jsonb) AS r`);
  }

  async importMemory(raw: unknown) {
    const b = parse(memoryImportSchema, raw);
    return this.run<{ imported: number; skipped: number; data: Mem }>(Prisma.sql`SELECT my_memory_import(${JSON.stringify(b.data)}::jsonb) AS r`);
  }
}
