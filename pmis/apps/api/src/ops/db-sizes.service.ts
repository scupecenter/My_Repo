import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DbService } from '../db/db.service';

export interface DbSizesDto {
  database_bytes: number;
  tables: { name: string; total_bytes: number; approx_rows: number }[];
}

/** Migration 0914: the database size and its 20 largest tables. Read only; the database function admits a System Admin only. */
@Injectable()
export class DbSizesService {
  constructor(private readonly db: DbService) {}

  async get(): Promise<DbSizesDto> {
    const rows = await this.db.tx.$queryRaw<{ r: DbSizesDto }[]>(Prisma.sql`SELECT admin_db_sizes() AS r`);
    return rows[0]!.r;
  }
}
