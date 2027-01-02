import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put } from "@nestjs/common";
import { Auth } from "../auth/decorators";
import type { AuthContext } from "../auth/auth.types";
import { SalesReadinessService } from "./sales-readiness.service";

/**
 * PMO bundle J-5 (migrations 9960-9965): the sales-readiness surface (installer, license, setup
 * wizard, backup/restore, audit export, support/SLA). Reads need admin.settings view and every
 * write admin.settings edit (both enforced in the service, before the guarded database writers:
 * admin.settings edit for all regions, reason, audited). License revoke, restore request,
 * signed-license import, entitlement record saves and the three sales settings saves additionally
 * require a fresh step-up (401 step_up_required otherwise). The license key is hashed in the service; the key itself never
 * reaches the database. Nothing here gates on the PMO type, and nothing here activates SMTP or
 * VAPID: the expiry/seal/retention tick is wired into the central hourly job step
 * (sales_readiness_tick, 9968) behind its registry switch, seeded OFF until an admin
 * activates it by the separate decision the spec declares. The module gate
 * judges PMO/Connect feature routes through the central route map
 * (license-module.guard.ts); these sales-readiness routes stay open.
 */
@Controller("sales-readiness")
export class SalesReadinessController {
  constructor(private readonly svc: SalesReadinessService) {}

  @Get("status")
  status() {
    return this.svc.status();
  }

  @Get("installation/runs")
  installationRuns() {
    return this.svc.installationRuns();
  }

  @Post("installation/runs")
  @HttpCode(200)
  recordRun(@Body() body: unknown) {
    return this.svc.recordRun(body);
  }

  @Get("license")
  license() {
    return this.svc.license();
  }

  @Post("license/activate")
  @HttpCode(200)
  activateLicense(@Body() body: unknown) {
    return this.svc.activateLicense(body);
  }

  @Post("license/revoke")
  @HttpCode(200)
  revokeLicense(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.svc.revokeLicense(auth, body);
  }

  @Get("setup")
  setup() {
    return this.svc.setup();
  }

  @Post("setup/step")
  @HttpCode(200)
  recordStep(@Body() body: unknown) {
    return this.svc.recordStep(body);
  }

  @Post("setup/complete")
  @HttpCode(200)
  completeSetup(@Body() body: unknown) {
    return this.svc.completeSetup(body);
  }

  @Get("backups")
  backups() {
    return this.svc.backups();
  }

  @Post("backups/record")
  @HttpCode(200)
  recordBackup(@Body() body: unknown) {
    return this.svc.recordBackup(body);
  }

  @Post("backups/:id/drill")
  @HttpCode(200)
  recordDrill(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.recordDrill(id, body);
  }

  @Post("backups/:id/restore-request")
  @HttpCode(200)
  requestRestore(@Auth() auth: AuthContext, @Param("id") id: string, @Body() body: unknown) {
    return this.svc.requestRestore(auth, id, body);
  }

  @Get("audit/exports")
  auditExports() {
    return this.svc.auditExports();
  }

  @Post("audit/export")
  @HttpCode(200)
  exportAudit(@Body() body: unknown) {
    return this.svc.exportAudit(body);
  }

  @Post("audit/exports/:id/verify")
  @HttpCode(200)
  verifyExport(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.verifyExport(id, body);
  }

  @Post("audit/seal")
  @HttpCode(200)
  sealAudit(@Body() body: unknown) {
    return this.svc.sealAudit(body);
  }

  @Get("support/sla")
  sla() {
    return this.svc.sla();
  }

  @Put("support/sla/:plan")
  saveSla(@Param("plan") plan: string, @Body() body: unknown) {
    return this.svc.saveSla(plan, body);
  }

  @Get("support/cases")
  cases() {
    return this.svc.cases();
  }

  @Post("support/cases")
  @HttpCode(200)
  openCase(@Body() body: unknown) {
    return this.svc.openCase(body);
  }

  @Patch("support/cases/:id")
  setCaseStatus(@Param("id") id: string, @Body() body: unknown) {
    return this.svc.setCaseStatus(id, body);
  }

  // --- License entitlements, vendor support, offline packages (9966) ---
  @Get("entitlements/settings")
  entitlementsSettings() { return this.svc.entitlementsSettings(); }

  @Put("entitlements/settings")
  saveEntitlementsSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveEntitlementsSettings(auth, body); }

  @Get("entitlements")
  entitlements() { return this.svc.entitlements(); }

  @Post("entitlements/:kind")
  @HttpCode(200)
  saveEntitlements(@Auth() auth: AuthContext, @Param("kind") kind: string, @Body() body: unknown) { return this.svc.saveEntitlements(auth, kind, body); }

  @Get("entitlements/module/:module")
  moduleAllowed(@Param("module") module: string) { return this.svc.moduleAllowed(module); }

  // --- Signed-update trust (9967) ---
  @Get("update-trust/settings")
  updateTrustSettings() { return this.svc.updateTrustSettings(); }

  @Put("update-trust/settings")
  saveUpdateTrustSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveUpdateTrustSettings(auth, body); }

  // --- Signed-license protection + protection screen (9968) ---
  @Get("protection")
  protection() { return this.svc.protection(); }

  @Get("protection/settings")
  protectionSettings() { return this.svc.protectionSettings(); }

  @Put("protection/settings")
  saveProtectionSettings(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.saveProtectionSettings(auth, body); }

  @Post("license/evaluation")
  @HttpCode(200)
  startLicenseEvaluation(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.startLicenseEvaluation(auth, body); }

  @Post("license/import-signed")
  @HttpCode(200)
  importSignedLicense(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.importSignedLicense(auth, body); }

  // --- License completion (9981): verify before activate/import, expiry-notice switch ---
  @Post("license/verify")
  @HttpCode(200)
  verifyLicense(@Body() body: unknown) { return this.svc.verifyLicense(body); }

  @Get("license/expiry-job")
  licenseExpiryJob() { return this.svc.licenseExpiryJob(); }

  @Put("license/expiry-job")
  setLicenseExpiryJob(@Auth() auth: AuthContext, @Body() body: unknown) { return this.svc.setLicenseExpiryJob(auth, body); }

}
