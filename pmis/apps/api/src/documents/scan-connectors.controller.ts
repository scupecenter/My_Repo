import { Body, Controller, Post } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { ScanConnectorsService } from "./scan-connectors.service";

/** Packages 30/58 doors under the existing documents surface. */
@Controller("documents/scan-connectors")
export class ScanConnectorsController {
  constructor(private readonly svc: ScanConnectorsService) {}

  @Post("test")
  test(@Auth() auth: AuthContext, @Body() body: { key?: string }) {
    return this.svc.testConnection(auth, String(body?.key ?? "documents.scan_connectors"));
  }

  @Post("virustotal/lookup")
  vt(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.virusTotalLookup(auth, body); }

  @Post("icap/scan")
  icap(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.icapScan(auth, body); }

  @Post("wipe")
  wipe(@Auth() auth: AuthContext, @Body() body: { key?: string }) {
    return this.svc.wipe(auth, String(body?.key ?? "documents.scan_connectors"));
  }
}
