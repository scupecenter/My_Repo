// Prisma CLI configuration (Prisma 7): the datasource URL lives here, not in
// schema.prisma. `dotenv/config` loads pmis/apps/api/.env for local runs;
// in CI and on the server DATABASE_URL comes from the environment.
// The datasource is only set when DATABASE_URL is present: `prisma generate`
// (which runs in `npm ci` postinstall, with no DATABASE_URL set) must not fail
// for a missing URL. A migrate command without DATABASE_URL fails then with
// a clear "no datasource URL" error instead of a config load error.
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const databaseUrl = process.env.DATABASE_URL;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  ...(databaseUrl ? { datasource: { url: databaseUrl } } : {}),
});
