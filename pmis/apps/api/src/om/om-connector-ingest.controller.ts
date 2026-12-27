import { Body, Controller, Get, Post, Put } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { OmConnectorIngestService } from "./om-connector-ingest.service";

/** Packages 29/44/56 doors under the existing O&M operations surface. */
@Controller("om/operations/connector")
export class OmConnectorIngestController {
  constructor(private readonly svc: OmConnectorIngestService) {}

  @Get("config")
  config(@Auth() auth: AuthContext) { return this.svc.config(auth); }

  @Put("config")
  saveConfig(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.saveConfig(auth, body); }

  @Post("wipe")
  wipe(@Auth() auth: AuthContext, @Body() body: { key?: string }) {
    return this.svc.wipe(auth, String(body?.key ?? ""));
  }

  @Post("test")
  test(@Auth() auth: AuthContext, @Body() body: { key?: string }) {
    return this.svc.testConnection(auth, String(body?.key ?? "om.oss_ingestion"));
  }

  @Post("ingest")
  ingest(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.ingestBatch(auth, body); }

  @Post("telemetry")
  telemetry(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.ingestTelemetry(auth, body); }

  @Post("collector")
  collector(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.ingestCollector(auth, body); }

  @Get("unmapped")
  unmapped(@Auth() auth: AuthContext) { return this.svc.unmapped(auth); }

  @Post("unmapped/resolve")
  resolve(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.resolveUnmapped(auth, body); }

  @Post("bridge-payload")
  bridge(@Auth() auth: AuthContext, @Body() body: never) { return this.svc.bridgePayload(auth, body); }

  @Get("deliveries")
  deliveries(@Auth() auth: AuthContext) { return this.svc.deliveries(auth); }

  @Post("deliveries/requeue")
  requeue(@Auth() auth: AuthContext, @Body() body: { id?: string }) {
    return this.svc.requeueDelivery(auth, String(body?.id ?? ""));
  }
}
