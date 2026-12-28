import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { DbCallService } from "../db/db-call.service";

/** Jira surface (18): Report Center rows. No secret in any response. */
@Injectable()
export class JiraProviderExtService {
  constructor(private readonly dbCall: DbCallService, private readonly access: AccessService) {}
  async report(auth: AuthContext) {
    await this.access.requireAdmin("admin.settings", "view");
    return this.dbCall.call(auth, Prisma.sql`SELECT jira_provider_report_json() AS r`);
  }
}
