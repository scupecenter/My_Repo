/**
 * The secret registry (99985): every sealed secret the system holds, the one
 * permission that governs it, and how it rotates. One row per secret — a
 * holder of `admin.secret_smtp` edit may rotate the SMTP password and nothing
 * else; the inventory screen shows a secret only to its own permission (or a
 * System Admin). Values never appear here: has_secret, key id and times only.
 */
type SecretRotation = 'rewrap' | 'generate' | 'replace';

export interface SecretDef {
  /** Stable key, e.g. `transport.smtp`, `integrations.<connection key>`. */
  key: string;
  labelEn: string;
  labelAr: string;
  /** Grantable screen key (permissions catalogue) governing this secret alone. */
  moduleKey: string;
  rotation: SecretRotation;
  /** Where the admin replaces the value when rotation is `replace`. */
  replaceScreen: string;
}

export const SECRET_DEFS: readonly SecretDef[] = [
  { key: 'transport.smtp', labelEn: 'SMTP password / email API key', labelAr: 'كلمة مرور SMTP / مفتاح بريد API', moduleKey: 'admin.secret_smtp', rotation: 'rewrap', replaceScreen: '/admin/settings/alerts/mail' },
  { key: 'transport.vapid', labelEn: 'Web-push VAPID private key', labelAr: 'مفتاح VAPID الخاص للإشعارات', moduleKey: 'admin.secret_vapid', rotation: 'rewrap', replaceScreen: '/admin/settings/alerts/web-push' },
  { key: 'mail.bounce_webhook', labelEn: 'Mail bounce webhook signing secret', labelAr: 'سر توقيع ويبهوك ارتداد البريد', moduleKey: 'admin.secret_mail_bounce', rotation: 'generate', replaceScreen: '/admin/settings/alerts/mail' },
  { key: 'ai.write.draft_records', labelEn: 'AI write token (draft records)', labelAr: 'توكن كتابة الذكاء (مسودات)', moduleKey: 'admin.secret_ai_write', rotation: 'rewrap', replaceScreen: '/admin/settings/ai/write' },
  { key: 'ai.write.comments', labelEn: 'AI write token (comments)', labelAr: 'توكن كتابة الذكاء (تعليقات)', moduleKey: 'admin.secret_ai_write', rotation: 'rewrap', replaceScreen: '/admin/settings/ai/write' },
  { key: 'ai.write.status_moves', labelEn: 'AI write token (status moves)', labelAr: 'توكن كتابة الذكاء (نقل الحالة)', moduleKey: 'admin.secret_ai_write', rotation: 'rewrap', replaceScreen: '/admin/settings/ai/write' },
  { key: 'ai.write.documents', labelEn: 'AI write token (documents)', labelAr: 'توكن كتابة الذكاء (مستندات)', moduleKey: 'admin.secret_ai_write', rotation: 'rewrap', replaceScreen: '/admin/settings/ai/write' },
  { key: 'mobile.push.apns', labelEn: 'APNs push key', labelAr: 'مفتاح إشعارات APNs', moduleKey: 'admin.secret_mobile_push', rotation: 'rewrap', replaceScreen: '/admin/settings/connect/mobile' },
  { key: 'mobile.push.fcm', labelEn: 'FCM service account', labelAr: 'حساب خدمة FCM', moduleKey: 'admin.secret_mobile_push', rotation: 'rewrap', replaceScreen: '/admin/settings/connect/mobile' },
  { key: 'mobile.push.google_services', labelEn: 'google-services.json', labelAr: 'ملف google-services.json', moduleKey: 'admin.secret_mobile_push', rotation: 'rewrap', replaceScreen: '/admin/settings/connect/mobile' },
  { key: 'mobile.push.ios_certificate', labelEn: 'iOS signing certificate', labelAr: 'شهادة توقيع iOS', moduleKey: 'admin.secret_mobile_push', rotation: 'rewrap', replaceScreen: '/admin/settings/connect/mobile' },
  { key: 'mobile.push.ios_profile', labelEn: 'iOS provisioning profile', labelAr: 'ملف تجهيز iOS', moduleKey: 'admin.secret_mobile_push', rotation: 'rewrap', replaceScreen: '/admin/settings/connect/mobile' },
  { key: 'mobile.build.github_token', labelEn: 'Mobile build dispatch token', labelAr: 'توكن إطلاق بناء الجوال', moduleKey: 'admin.secret_mobile_build', rotation: 'rewrap', replaceScreen: '/admin/settings/connect/mobile' },
  { key: 'observability.otel_exporter', labelEn: 'OpenTelemetry exporter secret', labelAr: 'سر مصدّر OpenTelemetry', moduleKey: 'admin.secret_integrations', rotation: 'replace', replaceScreen: '/admin/settings/alerts/automation' },
  { key: 'mobile.signing', labelEn: 'Android signing keystore', labelAr: 'مخزن مفتاح توقيع أندرويد', moduleKey: 'admin.secret_mobile_build', rotation: 'replace', replaceScreen: '/admin/settings/connect/mobile' },
] as const;

const BY_KEY = new Map(SECRET_DEFS.map((d) => [d.key, d]));

/** Integration connections are dynamic: one secret per connection key. */
export function secretDef(key: string): SecretDef | null {
  const fixed = BY_KEY.get(key);
  if (fixed) return fixed;
  if (/^integrations\.[a-z0-9_.-]{1,80}$/.test(key)) {
    return {
      key,
      labelEn: `Integration secret (${key.slice('integrations.'.length)})`,
      labelAr: `سر تكامل (${key.slice('integrations.'.length)})`,
      moduleKey: 'admin.secret_integrations',
      rotation: 'rewrap',
      replaceScreen: '/admin/settings/integrations',
    };
  }
  return null;
}
