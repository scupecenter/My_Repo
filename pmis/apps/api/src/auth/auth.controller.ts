import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ProblemException, problems } from '../common/problem';
import { AuthService, LoginResult, PublicSessionPolicy, SessionBody } from './auth.service';
import { PendingBody } from './auth.service';
import { TwoFactorService } from './two-factor.service';
import type { AuthContext } from './auth.types';
import { AllowIncomplete, Auth, Public } from './decorators';
import { SessionService } from './session.service';
import { PasswordResetService } from './password-reset.service';
import { NewDeviceService } from '../security/new-device.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly twoFactor: TwoFactorService,
    private readonly resets: PasswordResetService,
    private readonly newDevice: NewDeviceService,
  ) {}

  /** "Forgot password" (0162): the same answer whether or not the account exists. */
  @Public()
  @Post('local/password-reset/request')
  @HttpCode(202)
  async passwordResetRequest(@Req() req: Request, @Body() body: unknown): Promise<{ accepted: true }> {
    this.needJson(req);
    await this.resets.request(body, req.ip ?? null, req.header('user-agent'), req.id ?? '');
    return { accepted: true };
  }

  /** The link from the mail plus the new password. Nothing is signed in: the person signs in afterwards (two-factor still applies). */
  @Public()
  @Post('local/password-reset/confirm')
  @HttpCode(204)
  async passwordResetConfirm(@Req() req: Request, @Body() body: unknown): Promise<void> {
    this.needJson(req);
    await this.resets.confirm(body, req.ip ?? null, req.header('user-agent'), req.id ?? '');
  }

  /** Public session policy for the login screen: remember-me availability/default and safe cookie summary. */
  @Public()
  @Get('session-policy')
  sessionPolicy(): PublicSessionPolicy {
    return this.auth.publicSessionPolicy();
  }

  @Public()
  @Post('local/login')
  @HttpCode(200)
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<SessionBody | PendingBody> {
    if (!req.is('application/json')) throw problems.badRequest('Send the request as Content-Type: application/json.');
    const r: LoginResult = await this.auth.login(body, req.ip ?? null, req.header('user-agent'), req.id ?? '', this.newDevice.deviceFrom(req), req.headers);
    if (r.newDevice) this.newDevice.setDeviceCookie(res, r.newDevice);
    if (r.kind === 'pending') {
      this.twoFactor.setPendingCookie(res, r.token);
      return r.body;
    }
    this.sessions.setCookie(res, r.token, this.cookieSession(r.body));
    return r.body;
  }

  /** Second step of sign-in: the code (or a recovery code) with the pending sign-in cookie. */
  @Public()
  @Post('local/2fa')
  @HttpCode(200)
  async twoFactorSignIn(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<SessionBody> {
    this.needJson(req);
    const { token, body: session } = await this.auth.twoFactorSignIn(this.twoFactor.pendingTokenFrom(req), body, req.ip ?? null, req.header('user-agent'), req.id ?? '', req.headers);
    this.twoFactor.clearPendingCookie(res);
    this.sessions.setCookie(res, token, this.cookieSession(session));
    return session;
  }

  /** Second step with a passkey (0294): the challenge for the pending sign-in. */
  @Public()
  @Post('local/2fa/passkey/options')
  @HttpCode(200)
  async passkeyOptions(@Req() req: Request): Promise<{ available: boolean; options: Record<string, unknown> | null }> {
    this.needJson(req);
    return this.auth.passkeySignInOptions(this.twoFactor.pendingTokenFrom(req), req.ip ?? null, req.id ?? '');
  }

  /** Second step with a passkey (0294) instead of the code. */
  @Public()
  @Post('local/2fa/passkey')
  @HttpCode(200)
  async passkeySignIn(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<SessionBody> {
    this.needJson(req);
    const { token, body: session } = await this.auth.passkeySignIn(this.twoFactor.pendingTokenFrom(req), body, req.ip ?? null, req.header('user-agent'), req.id ?? '', req.headers);
    this.twoFactor.clearPendingCookie(res);
    this.sessions.setCookie(res, token, this.cookieSession(session));
    return session;
  }

  /** Second step of a sign-in from a new browser (0292): the code mailed to the account. Same pending cookie as the two-factor step. */
  @Public()
  @Post('local/2fa/device-code')
  @HttpCode(200)
  async deviceCode(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<SessionBody> {
    this.needJson(req);
    const { token, body: session } = await this.auth.deviceCodeSignIn(this.twoFactor.pendingTokenFrom(req), body, req.ip ?? null, req.header('user-agent'), req.id ?? '', req.headers);
    this.twoFactor.clearPendingCookie(res);
    this.sessions.setCookie(res, token, this.cookieSession(session));
    return session;
  }

  @Public()
  @Post('local/2fa/enrol/start')
  @HttpCode(200)
  enrolStart(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<Record<string, unknown>> {
    this.needJson(req);
    res.setHeader('Cache-Control', 'no-store');
    return this.auth.enrolStart(this.twoFactor.pendingTokenFrom(req), body, req.ip ?? null, req.id ?? '');
  }

  @Public()
  @Post('local/2fa/enrol/confirm')
  @HttpCode(200)
  async enrolConfirm(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<{ session: SessionBody; recovery_codes: string[] }> {
    this.needJson(req);
    res.setHeader('Cache-Control', 'no-store');
    const r = await this.auth.enrolConfirm(this.twoFactor.pendingTokenFrom(req), body, req.ip ?? null, req.header('user-agent'), req.id ?? '', req.headers);
    this.twoFactor.clearPendingCookie(res);
    this.sessions.setCookie(res, r.token, this.cookieSession(r.body));
    return { session: r.body, recovery_codes: r.recovery_codes };
  }

  @Post('local/2fa/recovery-codes')
  @HttpCode(200)
  recoveryCodes(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<{ recovery_codes: string[]; recovery_codes_remaining: number }> {
    this.needLocal(auth);
    res.setHeader('Cache-Control', 'no-store');
    return this.auth.regenerateRecoveryCodes(auth, body);
  }

  @AllowIncomplete()
  @Get('session')
  session(@Auth() auth: AuthContext): Promise<SessionBody> {
    return this.auth.sessionBody(auth);
  }

  @AllowIncomplete()
  @Post('logout')
  @HttpCode(204)
  async logout(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(auth);
    this.sessions.clearCookie(res);
  }

  @AllowIncomplete()
  @Post('local/password')
  @HttpCode(200)
  async password(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<SessionBody> {
    this.needLocal(auth);
    const r = await this.auth.changePassword(auth, body);
    this.sessions.setCookie(res, r.token, this.cookieSession(r.body)); // rotated token (the old cookie is dead)
    return r.body;
  }

  /** 0143: the first-sign-in employee-ID link of the M365 path. Answers 409 for every session until M365 and the staff registry exist (Q625). */
  @AllowIncomplete()
  @Post('employee-id')
  @HttpCode(200)
  linkEmployeeId(@Auth() auth: AuthContext, @Body() body: unknown): Promise<SessionBody> {
    return this.auth.linkEmployeeId(auth, body);
  }

  @AllowIncomplete()
  @Post('local/step-up')
  @HttpCode(200)
  async stepUp(@Auth() auth: AuthContext, @Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<SessionBody> {
    this.needLocal(auth);
    const r = await this.auth.localStepUp(auth, body, req.headers);
    this.sessions.setCookie(res, r.token, this.cookieSession(r.body)); // rotated token (the old cookie is dead)
    return r.body;
  }

  private cookieSession(body: SessionBody): { rememberMe: boolean; expiresAt: Date } {
    return { rememberMe: body.remember_me, expiresAt: body.absolute_expires_at };
  }

  private needJson(req: Request): void {
    if (!req.is('application/json')) throw problems.badRequest('Send the request as Content-Type: application/json.');
  }

  private needLocal(auth: AuthContext): void {
    if (auth.session.authMethod !== 'local') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This session did not sign in with a local password.' });
    }
  }
}
