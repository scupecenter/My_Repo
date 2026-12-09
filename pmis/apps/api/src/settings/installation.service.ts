import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { AccessService } from "../access/access.service";
import { DbService } from "../db/db.service";

interface InfoJson {
  database_version: string | null;
  database_timezone: string | null;
  migrations_applied: number | null;
  last_migration: string | null;
  first_migration_at: string | null;
  last_migration_at: string | null;
}

const STARTED_AT = new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString();

/** The first value of the environment that is set and short enough to be a build label (a commit id or a tag); null when none is set. Never a path or a secret. */
function buildLabel(): string | null {
  for (const k of ["BUILD_SHA", "GIT_COMMIT", "SOURCE_VERSION", "COMMIT_SHA"]) {
    const v = process.env[k]?.trim();
    if (v && /^[A-Za-z0-9._-]{4,64}$/.test(v)) return v;
  }
  return null;
}

/**
 * SET-PROP-6 (contract 0.15.2794): the read only Installation panel of Settings > Data. What the installation is made of: the application version and build label, the
 * runtime, the database version and time zone, and the migration level. Needs `admin.settings` view. It changes nothing and returns no setting value, path or secret.
 */
@Injectable()
export class InstallationService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  /** GET /settings/installation */
  async get() {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: InfoJson }[]>(Prisma.sql`SELECT installation_info() AS j`);
    const j = r[0]!.j;
    return {
      app: { version: process.env.npm_package_version ?? "0.1.0", build: buildLabel() },
      runtime: { node: process.version, environment: process.env.NODE_ENV ?? "development", started_at: STARTED_AT, uptime_seconds: Math.round(process.uptime()) },
      database: { version: j.database_version, timezone: j.database_timezone },
      migrations: { applied: j.migrations_applied, last: j.last_migration, first_at: j.first_migration_at, last_at: j.last_migration_at },
    };
  }
}
