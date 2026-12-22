import { Body, Controller, Get, Headers, Param, Post, Put, Query } from "@nestjs/common";
import type { AuthContext } from "../auth/auth.types";
import { Auth } from "../auth/decorators";
import { ErpIntegrationService } from "./erp.service";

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
  saveInboundLink(@Auth() _auth: AuthContext, @Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    void _auth; return this.svc.saveInboundLink(id, ifMatch, body);
  }
}

/** Integration operations (contract tag `integration`): the main-menu screens - Runs, Journal, Dead letter, Conflicts,
 * Reconciliation, Health, record refs, provenance, attachments, rollback. */
@Controller("integration")
export class ErpOpsController {
  constructor(private readonly svc: ErpIntegrationService) {}

  @Get("links")
  links(@Auth() _auth: AuthContext) { void _auth; return this.svc.links(); }

  @Get("runs")
  runs(@Auth() _auth: AuthContext, @Query("link") link: string | undefined) { void _auth; return this.svc.runsList(link); }

  @Post("links/:id/run-now")
  runNow(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.runNow(id, body); }

  @Get("journal")
  journal(@Auth() _auth: AuthContext, @Query("link") link: string | undefined) { void _auth; return this.svc.journal(link); }

  @Get("circuits")
  circuits(@Auth() _auth: AuthContext) { void _auth; return this.svc.circuits(); }

  @Post("circuits/:key/reset")
  circuitReset(@Auth() _auth: AuthContext, @Param("key") key: string, @Body() body: unknown) {
    void _auth; return this.svc.circuitReset(key, body);
  }

  @Get("dead-letter")
  deadLetter(@Auth() _auth: AuthContext, @Query("link") link: string | undefined) { void _auth; return this.svc.deadLetter(link); }

  @Post("deliveries/:id/requeue")
  requeue(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.requeue(id, body); }

  @Post("deliveries/:id/discard")
  discard(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.discard(id, body); }

  @Post("outbox/:id/requeue")
  requeueOutbox(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.requeueOutbox(id, body); }

  @Post("links/:id/pause")
  pauseLink(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.pauseLink(id, body); }

  @Post("links/:id/silence")
  silenceLink(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.silenceLink(id, body); }

  @Get("links/:id/policies")
  linkPolicies(@Auth() _auth: AuthContext, @Param("id") id: string) { void _auth; return this.svc.linkPoliciesGet(id); }

  @Put("links/:id/policies")
  saveLinkPolicies(@Auth() _auth: AuthContext, @Param("id") id: string, @Headers("if-match") ifMatch: string | undefined, @Body() body: unknown) {
    void _auth; return this.svc.linkPoliciesPut(id, ifMatch, body);
  }

  @Get("reconciliation")
  reconciliation(@Auth() _auth: AuthContext, @Query("link") link: string | undefined, @Query("cursor") cursor: string | undefined) {
    void _auth; return this.svc.reconciliation(link, cursor);
  }

  @Get("graph")
  graph(@Auth() _auth: AuthContext) { void _auth; return this.svc.graph(); }

  @Get("ownership")
  ownership(@Auth() _auth: AuthContext, @Query("register") register: string | undefined) { void _auth; return this.svc.ownershipList(register); }

  @Put("ownership")
  saveOwnership(@Auth() _auth: AuthContext, @Body() body: unknown) { void _auth; return this.svc.ownershipPut(body); }

  @Get("conflicts")
  conflicts(@Auth() _auth: AuthContext, @Query("link") link: string | undefined, @Query("state") state: string | undefined) {
    void _auth; return this.svc.conflicts(link, state);
  }

  @Post("conflicts/:id/resolve")
  resolve(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.resolve(id, body); }

  @Get("health")
  health(@Auth() _auth: AuthContext) { void _auth; return this.svc.health(); }

  @Get("links/:id/health")
  linkHealth(@Auth() _auth: AuthContext, @Param("id") id: string) { void _auth; return this.svc.health(id); }

  @Get("runs/:id/rollback-preview")
  rollbackPreview(@Auth() _auth: AuthContext, @Param("id") id: string) { void _auth; return this.svc.rollbackPreview(id); }

  @Post("runs/:id/rollback")
  rollback(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.rollback(id, body); }

  @Get("record-refs")
  recordRefs(@Auth() _auth: AuthContext, @Query("link") link: string | undefined, @Query("register") register: string | undefined) {
    void _auth; return this.svc.recordRefs(link, register);
  }

  @Get("records/:id/provenance")
  provenance(@Auth() _auth: AuthContext, @Param("id") id: string) { void _auth; return this.svc.provenance(id); }

  @Get("attachments")
  attachments(@Auth() _auth: AuthContext, @Query("link") link: string | undefined, @Query("record") record: string | undefined) {
    void _auth; return this.svc.attachments(link, record);
  }

  @Post("links/:id/reconcile")
  reconcile(@Auth() _auth: AuthContext, @Param("id") id: string, @Body() body: unknown) { void _auth; return this.svc.reconcile(id, body); }
}

/** The token-facing feeds (scope integrations:read, GET-only by the token rules): the delta feed and the tombstones. */
@Controller("integration/feeds")
export class ErpFeedController {
  constructor(private readonly svc: ErpIntegrationService) {}

  @Get("delta")
  delta(@Query("register") register: string | undefined, @Query("cursor") cursor: string | undefined, @Query("limit") limit: string | undefined) {
    return this.svc.feed("delta", register, cursor, limit);
  }

  @Get("tombstones")
  tombstones(@Query("register") register: string | undefined, @Query("cursor") cursor: string | undefined, @Query("limit") limit: string | undefined) {
    return this.svc.feed("tombstones", register, cursor, limit);
  }
}
