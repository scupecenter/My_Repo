import { Injectable } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { DbCallService } from "../db/db-call.service";

/** Mail provider surfaces (17+49): Report Center rows + Connect Mobile summary. No secret in any response. */
@Injectable()
export class MailProviderExtService {
  constructor(private readonly dbCall: DbCallService, private readonly access: AccessService) {}
  async report(auth: AuthContext) {
    await this.access.requireAdmin("admin.settings", "view");
    return this.dbCall.call(auth, Prisma.sql`SELECT mail_provider_report_json() AS r`);
  }
  mobileSummary() {
    return { providers: [
      { key: "graph", label_en: "Microsoft Graph", label_ar: "مايكروسوفت جراف", operations: ["fetch", "send"] },
      { key: "ews", label_en: "Exchange EWS", label_ar: "إكستشينج EWS", operations: ["fetch", "send"] },
      { key: "imap", label_en: "IMAP", label_ar: "IMAP", operations: ["fetch", "send"] },
      { key: "gmail", label_en: "Gmail API", label_ar: "جيميل", operations: ["fetch", "send", "watch", "history", "push"] },
    ] };
  }
}
