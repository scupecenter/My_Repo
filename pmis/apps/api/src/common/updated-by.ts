import { Prisma } from "../generated/prisma/client";
import type { AuthContext } from "./auth.types";
import { ProblemException } from "./problem";

/**
 * Shared helpers for settings surfaces whose stored JSON carries an
 * updated_by user id: resolve it to the display name the screens show, and
 * gate reads/writes to System Admins with the surface's own refusal detail.
 * The database doors repeat both checks; this only shapes the response and
 * fails fast with the same problem shape.
 */
interface SettingsDbCaller {
  call<T>(auth: AuthContext, sql: Prisma.Sql): Promise<T>;
}

interface SystemAdminCheck {
  isSystemAdmin(): Promise<boolean>;
}

export async function requireSystemAdmin(access: SystemAdminCheck, detail: string): Promise<void> {
  if (!(await access.isSystemAdmin())) throw new ProblemException(403, "action_forbidden", { detail });
}

export async function readSettings<T extends { updated_by: string | null }>(
  access: SystemAdminCheck,
  dbCall: SettingsDbCaller,
  auth: AuthContext,
  detail: string,
  load: () => Promise<T>,
) {
  await requireSystemAdmin(access, detail);
  return withUpdatedBy(dbCall, auth, await load());
}

export async function withUpdatedBy<T extends { updated_by: string | null }>(
  dbCall: SettingsDbCaller,
  auth: AuthContext,
  setting: T,
) {
  const updatedById = setting.updated_by;
  const displayName = updatedById
    ? await dbCall.call<string | null>(
        auth,
        Prisma.sql`SELECT (SELECT display_name FROM users WHERE id = ${updatedById}::uuid) AS r`,
      )
    : null;
  return {
    ...setting,
    updated_by: updatedById ? { id: updatedById, display_name: displayName ?? "" } : null,
  };
}
