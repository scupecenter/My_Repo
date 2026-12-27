import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { MarketplaceService } from './marketplace.service';

/**
 * FT-32 (contract 0.15.5072): the App Marketplace (سوق الإضافات), Administration > Settings > Screens > App Marketplace. One catalogue of every
 * optional part of the system, each card naming the Settings screen that owns it, its permissions, external state, data policy, dependencies,
 * approval, security, rollback and release notes. The catalogue stores no switch of its own; the one global external kill switch
 * (`integrations.external_suspended`, System Admin only) has its own two routes below.
 */
@Controller('settings')
export class MarketplaceController {
  constructor(private readonly svc: MarketplaceService) {}

  @Get('marketplace')
  get() {
    return this.svc.get();
  }

  @Get('marketplace/external-suspended')
  async getExternalSuspended(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getExternalSuspended();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('marketplace/packages/test')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5, parts: 8 } }))
  testPackage(@UploadedFile() file: { buffer: Buffer; size: number } | undefined) { return this.svc.testPackage(file); }

  @Post('marketplace/packages/install')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 5, parts: 8 } }))
  installPackage(@UploadedFile() file: { buffer: Buffer; size: number } | undefined, @Body() body: unknown) {
    return this.svc.installPackage(file, body);
  }

  @Get('marketplace/packages')
  listPackages() { return this.svc.listPackages(); }

  @Put('marketplace/packages/:key/enabled')
  setPackageEnabled(@Param('key') key: string, @Body() body: unknown) { return this.svc.setPackageEnabled(key, body); }

  @Delete('marketplace/packages/:key')
  wipePackage(@Param('key') key: string, @Body() body: unknown) { return this.svc.wipePackage(key, body); }

  @Get('marketplace/packages/:key/translations')
  packageTranslations(@Param('key') key: string) { return this.svc.packageTranslations(key); }

  @Get('marketplace/remote')
  getRemoteCatalog() { return this.svc.getRemoteCatalog(); }

  @Put('marketplace/remote')
  saveRemoteCatalog(@Body() body: unknown) { return this.svc.saveRemoteCatalog(body); }

  @Post('marketplace/remote/test') @HttpCode(200)
  testRemoteCatalog(@Body() body: unknown) { return this.svc.testRemoteCatalog(body); }

  @Post('marketplace/remote/browse') @HttpCode(200)
  browseRemoteCatalog(@Body() body: unknown) { return this.svc.browseRemoteCatalog(body); }

  @Post('marketplace/remote/install') @HttpCode(200)
  installRemotePackage(@Body() body: unknown) { return this.svc.installRemotePackage(body); }

  @Delete('marketplace/remote')
  deleteRemoteCatalog(@Body() body: unknown) { return this.svc.deleteRemoteCatalog(body); }


  @Get('marketplace/payments')
  getPayments() { return this.svc.getPayments(); }

  @Put('marketplace/payments')
  savePayments(@Body() body: unknown) { return this.svc.savePayments(body); }

  @Post('marketplace/payments/test') @HttpCode(200)
  testPayments(@Body() body: unknown) { return this.svc.testPayments(body); }

  @Delete('marketplace/payments')
  deletePayments(@Body() body: unknown) { return this.svc.deletePayments(body); }

  @Post('marketplace/payments/checkout') @HttpCode(200)
  createPaymentCheckout(@Body() body: unknown) { return this.svc.createPaymentCheckout(body); }

  @Post('marketplace/payments/paypal/capture') @HttpCode(200)
  capturePayPalOrder(@Body() body: unknown) { return this.svc.capturePayPalOrder(body); }

  @Post('marketplace/payments/refund') @HttpCode(200)
  refundPayment(@Body() body: unknown) { return this.svc.refundPayment(body); }

  /** Stripe webhook (no session): HMAC over the raw body is the gate. */
  @Public()
  @Post('marketplace/payments/webhook/stripe') @HttpCode(200)
  stripeWebhook(@Req() req: Request & { rawBody?: Buffer },
    @Headers('stripe-signature') signature: string | undefined) {
    return this.svc.stripeWebhook(req.rawBody, signature);
  }

  /** PayPal webhook (no session): verified through PayPal's verify API. */
  @Public()
  @Post('marketplace/payments/webhook/paypal') @HttpCode(200)
  paypalWebhook(@Req() req: Request & { rawBody?: Buffer }, @Headers() headers: Record<string, string | undefined>) {
    return this.svc.paypalWebhook(req.rawBody, headers);
  }

  @Put('marketplace/external-suspended')
  async setExternalSuspended(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.setExternalSuspended(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}

