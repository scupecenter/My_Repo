import { readFileSync } from 'fs';
import { join } from 'path';

/** Shared readers for the door-gate tests: the SQL mirror file, its Prisma
 * migration twin, and one function body sliced out of a SQL file. One owner
 * so the 17 door-gate suites cannot drift apart. */
export const sqlOf = (base: string) => readFileSync(join(__dirname, '../../../db/sql', base), 'utf8');
export const mirrorOf = (dir: string) => readFileSync(join(__dirname, '../prisma/migrations', dir, 'migration.sql'), 'utf8');
export const fn = (sql: string, name: string) => { const i = sql.search(new RegExp(`FUNCTION (public\\.)?${name}\\s*\\(`)); return sql.slice(i, sql.indexOf('END $$;', i)); };
