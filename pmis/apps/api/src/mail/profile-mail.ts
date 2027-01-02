import type { SyslogService } from '../auth/syslog.service';
import type { MailMessage, MailPort } from './mail.port';
import { sendQuietly } from './noop-mail';

/** The text of the mails sent by the profile flows. They never carry a reason, a password or a link that signs in. */
export const PROFILE_MAIL = {
  verify: (code: string, until: string): Omit<MailMessage, 'to'> => ({
    category: 'email_change_verification',
    subject: 'Sham PMIS: confirm your new email address',
    text: `You asked to use this address for your Sham PMIS account. Open My profile in Sham PMIS and enter this code: ${code}\n`
      + `It works once and expires at ${until}. If you did not ask for this, ignore this message.\n\n`
      + `طلبت استخدام هذا البريد لحسابك في نظام Sham PMIS. افتح "ملفي الشخصي" وأدخل الرمز: ${code}\nإن لم تطلب ذلك فتجاهل هذه الرسالة.`,
  }),
  emailRequestedOld: (): Omit<MailMessage, 'to'> => ({
    category: 'security_notice',
    subject: 'Sham PMIS: a change of your sign-in email was requested',
    text: 'Someone signed in to your Sham PMIS account asked to change its sign-in email. An administrator must approve it. '
      + 'If this was not you, change your password and tell an administrator.\n\n'
      + 'طُلب تغيير بريد الدخول لحسابك في نظام Sham PMIS، ويجب أن يوافق عليه مسؤول. إن لم تكن أنت فغيّر كلمة المرور وأبلغ المسؤول.',
  }),
  emailDecided: (approved: boolean): Omit<MailMessage, 'to'> => ({
    category: 'email_change_decided',
    subject: approved ? 'Sham PMIS: your sign-in email was changed' : 'Sham PMIS: your email change was rejected',
    text: (approved
      ? 'The sign-in email of your Sham PMIS account was changed after an administrator approved the request. Your sessions were signed out: sign in again with the new address. '
      : 'An administrator rejected the request to change the sign-in email of your Sham PMIS account; it stays as it was. ')
      + 'See My profile for the details. If you did not ask for this, tell an administrator.\n\n'
      + (approved ? 'تم تغيير بريد الدخول لحسابك بعد موافقة المسؤول وتم إنهاء جلساتك، فسجّل الدخول من جديد بالعنوان الجديد.' : 'رفض المسؤول طلب تغيير بريد الدخول، ويبقى كما هو.'),
  }),
  phone: (what: 'requested' | 'approved' | 'rejected'): Omit<MailMessage, 'to'> => ({
    category: 'phone_change',
    subject: what === 'requested' ? 'Sham PMIS: a change of your sign-in phone was requested'
      : what === 'approved' ? 'Sham PMIS: your sign-in phone was changed' : 'Sham PMIS: your phone change was rejected',
    text: (what === 'requested' ? 'A change of the sign-in phone of your Sham PMIS account was requested and waits for an administrator. '
      : what === 'approved' ? 'The sign-in phone of your Sham PMIS account was changed after an administrator approved the request. '
        : 'An administrator rejected the request to change the sign-in phone of your Sham PMIS account; it stays as it was. ')
      + 'See My profile for the details. If you did not ask for this, change your password and tell an administrator.\n\n'
      + 'تغيّرت حالة طلب تغيير هاتف الدخول لحسابك في نظام Sham PMIS. راجع "ملفي الشخصي". إن لم تطلب ذلك فأبلغ المسؤول.',
  }),
  twoFactorOff: (byAdmin: boolean): Omit<MailMessage, 'to'> => ({
    category: 'security_notice',
    subject: 'Sham PMIS: two-factor sign-in was turned off',
    text: (byAdmin ? 'An administrator turned two-factor sign-in off for your Sham PMIS account. Your sessions were signed out. '
      : 'Two-factor sign-in was turned off on your Sham PMIS account from My profile. Your other sessions were signed out. ')
      + 'Your recovery codes no longer work. If you did not expect this, change your password and tell an administrator.\n\n'
      + 'تم إيقاف التحقق بخطوتين لحسابك في نظام Sham PMIS وإنهاء الجلسات الأخرى. إن لم تتوقع ذلك فغيّر كلمة المرور وأبلغ المسؤول.',
  }),
};

/** Mail through MailPort without failing the request; a failure is written to the System Log. */
export async function notifyByMail(mail: MailPort, syslog: SyslogService, to: (string | null | undefined)[], m: Omit<MailMessage, 'to'>,
  userId?: string): Promise<boolean> {
  return sendQuietly(mail, { ...m, to: to.filter((x): x is string => typeof x === 'string') }, (e) =>
    syslog.write('warn', 'mail_send_failed', { category: m.category, error: e instanceof Error ? e.message.split('\n')[0] : 'unknown' }, userId));
}
