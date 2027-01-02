import { Body, Controller, Get, Headers, Param, Post, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { ErpIntegrationService } from "../integrations/erp.service";

/** Integration admin (contract tag `settings`, migrations 9569-9579): the Settings tab - global settings, links, identities,
 * value maps, subscriptions, EDI templates and the inbound-source link. All writes take a reason; versioned saves take If-Match. */
@Controller("settings/integration")
export class ErpAdminController {
  constructor(private readonly svc: ErpIntegrationService) {}

  @Get("global")
  globalGet(@Auth() _auth: AuthContext) { void _auth; return this.svc.globalGet(); }

  @Put("global")
  globalPut(@Auth() _auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    void _auth; return this.svc.globalPut(ifMatch, body);
  }

  @Get("connectors")
  connectors(@Auth() _auth: AuthContext) { void _auth; return this.svc.connectors(); }

  @Post("connectors")
  registerConnector(@Auth() _auth: AuthContext, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    void _auth; return this.svc.registerConnector(ifMatch, body);
  }

  @Get("links")
  links(@Auth() _auth: AuthContext) { void _auth; return this.svc.links(); }

  @Post("links")
  createLink(@Auth() _auth: AuthContext, @Body() body: unknown) { void _auth; return this.svc.saveLink(undefined, undefined, body); }

  @Put("links/:id")
  updateLink(@Auth() _auth: AuthContext, @Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    void _auth; return this.svc.saveLink(id, ifMatch, body);
  }

  @Post("links/:id/archive")
  archiveLink(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.archiveLink(id, body); }

  @Get("identities")
  identities(@Auth() _auth: AuthContext, @Query("link") link: string | undefined) { void _auth; return this.svc.identitiesList(link); }

  @Post("identities")
  addIdentity(@Auth() _auth: AuthContext, @Body() body: unknown) { void _auth; return this.svc.addIdentity(body); }

  @Post("identities/:id/revoke")
  revokeIdentity(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.revokeIdentity(id, body); }

  @Get("links/:id/value-maps")
  valueMaps(@Auth() _auth: AuthContext, @Param("id") id: string) { void _auth; return this.svc.valueMapsGet(id); }

  @Put("links/:id/value-maps")
  saveValueMaps(@Auth() _auth: AuthContext, @Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    void _auth; return this.svc.saveValueMaps(id, ifMatch, body);
  }

  @Get("subscriptions")
  subscriptions(@Auth() _auth: AuthContext, @Query("link") link: string | undefined) { void _auth; return this.svc.subscriptions(link); }

  @Post("subscriptions")
  createSubscription(@Auth() _auth: AuthContext, @Body() body: unknown) { void _auth; return this.svc.saveSubscription(undefined, undefined, body); }

  @Put("subscriptions/:id")
  updateSubscription(@Auth() _auth: AuthContext, @Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    void _auth; return this.svc.saveSubscription(id, ifMatch, body);
  }

  @Post("subscriptions/:id/archive")
  archiveSubscription(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.archiveSubscription(id, body); }

  @Get("templates")
  ediTemplates(@Auth() _auth: AuthContext) { void _auth; return this.svc.ediTemplates(); }

  @Post("templates")
  createTemplate(@Auth() _auth: AuthContext, @Body() body: unknown) { void _auth; return this.svc.saveEdiTemplate(undefined, undefined, body); }

  @Put("templates/:id")
  updateTemplate(@Auth() _auth: AuthContext, @Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    void _auth; return this.svc.saveEdiTemplate(id, ifMatch, body);
  }

  @Post("templates/:id/archive")
  archiveTemplate(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.archiveEdiTemplate(id, body); }

  @Put("inbound-sources/:id/link")
  saveInboundLink(@Auth() _auth: AuthContext, @Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) { void _auth; return this.svc.saveInboundLink(id, ifMatch, body); }
}

