import { createHash, randomBytes } from 'node:crypto';

/**
 * C1-12 (migration 10303): the unsubscribe link in the scheduled-report mail footer.
 * The link carries a random token; only its sha256 hash is stored, it expires after
 * `reports.unsubscribe_token_days` (default 30) and using it marks it used, so a
 * forwarded or replayed link cannot unsubscribe anyone again. The mail body uses
 * `{{app_url}}` the same way `MailMessage` does, so the sender composes the footer
 * with a relative path and the mail layer expands the app address at send time.
 */
export const UNSUBSCRIBE_PATH = '/reports/unsubscribe';

export function generateUnsubscribeToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('hex');
  return { token, tokenHash: hashUnsubscribeToken(token) };
}

export function hashUnsubscribeToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function unsubscribePath(token: string): string {
  return `${UNSUBSCRIBE_PATH}/${token}`;
}

export function buildUnsubscribeFooter(args: {
  enabled: boolean;
  footerEn: string;
  footerAr: string;
  token: string;
  pauseToken?: string;
}): string {
  if (!args.enabled) return '';
  const lines = [
    '---',
    args.footerEn,
    `{{app_url}}${unsubscribePath(args.token)}`,
    args.footerAr,
    `{{app_url}}${unsubscribePath(args.token)}`,
  ];
  if (args.pauseToken) {
    lines.push(
      'To pause instead of unsubscribing, use this link:',
      `{{app_url}}${unsubscribePath(args.pauseToken)}?action=pause`,
      'لإيقاف الاستلام مؤقتاً بدلاً من إلغاء الاشتراك، استخدم هذا الرابط:',
      `{{app_url}}${unsubscribePath(args.pauseToken)}?action=pause`,
    );
  }
  return lines.join('\n');
}
