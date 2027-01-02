import { Body, Controller, Get, Header, Headers, HttpCode, Param, Post, Put, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { DashboardSharesService } from './dashboard-shares.service';

const esc = (s: unknown): string =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Strict public-page headers: no indexing, no framing, no referrer, nothing loads. */
function publicHeaders(res: Response): void {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  // X-Content-Type-Options: nosniff is set by the global securityHeaders layer.
}

function publicPage(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<meta name="robots" content="noindex, nofollow"><title>${esc(title)}</title>` +
    `<style>body{font-family:system-ui,sans-serif;margin:2rem auto;max-width:60rem;padding:0 1rem;color:#111}` +
    `pre{white-space:pre-wrap;word-break:break-word;background:#f6f6f6;padding:1rem;border-radius:.5rem;overflow:auto}` +
    `.note{color:#555}input,button{font:inherit;padding:.5rem}</style></head><body>${body}</body></html>`;
}

/**
 * Share links (0561; public snapshot links 999686, Master item 179). Internal
 * links need a session; the public route serves only the stored scrubbed
 * snapshot, read-only, with noindex/nofollow and strict CSP/X-Frame-Options.
 */
@Controller()
export class DashboardSharesController {
  constructor(private readonly shares: DashboardSharesService) {}

  /** My share links (a System Admin sees all of them), for Settings > Dashboard > Share links. */
  @Get('dashboard/share-links')
  @Header('Cache-Control', 'no-store')
  list() {
    return this.shares.list();
  }

  /** Share-link settings (public off by default); every signed-in user reads, an admin edits. */
  @Get('dashboard/share-links/settings')
  @Header('Cache-Control', 'no-store')
  settings() {
    return this.shares.settings();
  }

  @Put('dashboard/share-links/settings')
  saveSettings(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.shares.saveSettings(ifMatch, body);
  }

  /** Instant kill switch: every public link answers 403 while it is on. */
  @Post('dashboard/share-links/kill-switch')
  @HttpCode(200)
  killSwitch(@Body() body: unknown) {
    return this.shares.killSwitch(body);
  }

  /** Creates an internal envelope link, or (admin-enabled) a public snapshot link. The token is shown once. */
  @Post('dashboard/share-links')
  create(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.shares.create(auth, body);
  }

  /** The creator (or a System Admin) revokes a link; opening it afterwards answers 410. */
  @Post('dashboard/share-links/:id/revoke')
  @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.shares.revoke(auth, id, body);
  }

  /** The envelope of a shared view (label + dashboard query); counts and audits the open. */
  @Get('dashboard/shared/:token')
  @Header('Cache-Control', 'no-store')
  resolve(@Auth() auth: AuthContext, @Param('token') token: string) {
    return this.shares.resolve(auth, token);
  }

  /** Public snapshot page (no sign-in). 404 guessed/swapped target, 410 expired/revoked, 403 kill switch, 429 rate limit. */
  @Public()
  @Get('public/share/:token')
  async publicGet(
    @Req() req: Request,
    @Param('token') token: string,
    @Query() q: Record<string, string | undefined>,
    @Res() res: Response,
  ): Promise<void> {
    await this.publicOpen(req, token, q, undefined, res);
  }

  /** Passcode submission for a sensitive public link (the passcode travels in the body, never the URL/logs). */
  @Public()
  @Post('public/share/:token')
  @HttpCode(200)
  async publicPost(
    @Req() req: Request,
    @Param('token') token: string,
    @Body() body: { passcode?: string } | undefined,
    @Res() res: Response,
  ): Promise<void> {
    await this.publicOpen(req, token, {}, typeof body?.passcode === 'string' ? body.passcode : undefined, res);
  }

  private async publicOpen(
    req: Request,
    token: string,
    q: Record<string, string | undefined>,
    passcode: string | undefined,
    res: Response,
  ): Promise<void> {
    publicHeaders(res);
    const expect: Record<string, string> = {};
    for (const k of ['target_kind', 'target_id', 'project_id'] as const) {
      if (typeof q[k] === 'string' && q[k] !== '') expect[k] = q[k]!;
    }
    const r = await this.shares.publicOpen(
      token,
      { ip: req.ip, userAgent: req.header('user-agent') },
      Object.keys(expect).length > 0 ? expect : null,
      passcode,
    );
    const status = String(r.status ?? 'not_found');
    if (status === 'ok') {
      const title = String(r.label || 'Shared view');
      const exp = String(r.expires_at ?? '').slice(0, 16).replace('T', ' ');
      const asOf = String(r.snapshot_as_of ?? '').slice(0, 16).replace('T', ' ');
      res.status(200).type('html').send(publicPage(title,
        `<h1>${esc(title)}</h1><p class="note">Read-only copy, saved as of ${esc(asOf)} UTC. It expires ${esc(exp)} UTC. ` +
        `نسخة للقراءة فقط، محفوظة كما في الوقت أعلاه.</p><pre>${esc(JSON.stringify(r.snapshot, null, 2))}</pre>`));
      return;
    }
    if (status === 'passcode_required') {
      res.status(401).type('html').send(publicPage('Passcode required',
        `<h1>Passcode required</h1><p class="note">This shared view is protected by a passcode. ` +
        `هذا العرض محمي برمز مرور.</p><form method="post"><label>Passcode ` +
        `<input type="password" name="passcode" autocomplete="off" required></label> ` +
        `<button type="submit">Open</button></form>`));
      return;
    }
    const code = status === 'gone' ? 410 : status === 'forbidden' ? 403 : status === 'rate_limited' ? 429 : 404;
    if (code === 429) res.setHeader('Retry-After', String(r.retry_after ?? 60));
    const text = code === 410 ? 'This link is no longer active.'
      : code === 403 ? 'Public sharing is switched off.'
      : code === 429 ? 'Too many requests. Try again later.'
      : 'Link not found.';
    res.status(code).type('html').send(publicPage(text, `<h1>${esc(text)}</h1>`));
  }
}
