/**
 * "Where used" at row level (must-have م-10): the same idea as WHERE_USED (settingsWhereUsed.ts), generalised from
 * the section to the single setting row. First for the high-impact rows: the notification policy, the identity, the
 * operations limits and the retention. Each row names the screens, reports and rules that read that one setting, in
 * English and Arabic, with the screen to open when one exists. The test in rowWhereUsed.test.ts fails when a row
 * here has no text, or when a Settings section has no WHERE_USED entry.
 */
export interface RowWhereUsedEntry { en: string; ar: string; to?: string }

export const ROW_WHERE_USED: Readonly<Record<string, RowWhereUsedEntry>> = {
  'notifications-policy': {
    en: 'Who is notified and how (in the app, mail, push) for each kind of event: task assignments, approvals, snags, SLA breaches and the sensitive-setting notice. The matrix below decides the recipients; the notification switch turns the whole policy on or off.',
    ar: 'من يُبلَّغ وكيف (في التطبيق أو البريد أو الدفع) لكل نوع حدث: إسناد المهام والاعتمادات والملاحظات وتجاوزات SLA وإشعار تغيير الإعداد الحسّاس. تحدد المصفوفة أدناه المستلمين، ومفتاح الإشعارات يشغّل السياسة كلها أو يوقفها.',
  },
  identity: {
    en: 'The workspace name, logo and design shown to everyone: the top bar, the sign-in page, the mailed notices and the exported reports. Changing it changes what every person sees.',
    ar: 'اسم مساحة العمل وشعارها وتصميمها الظاهر للجميع: الشريط العلوي وصفحة تسجيل الدخول والإشعارات المرسلة والتقارير المصدَّرة. تغييرها يغيّر ما يراه كل شخص.',
  },
  'ops-limits': {
    en: 'The operational limits of the system, applied across screens and jobs: how many rows a list shows, how large an export may be, and how many mails one person receives in an hour.',
    ar: 'الحدود التشغيلية للنظام، وتُطبق في الشاشات والمهام: عدد صفوف القائمة وحجم التصدير الأقصى وعدد الرسائل البريدية التي يتلقاها الشخص في الساعة.',
  },
  retention: {
    en: 'How long the System Log and the security log are kept before they are cleared. The Audit Log is kept 10 years and is never purged. Reducing a value needs a fresh step-up and raises a critical alert to the System Admins.',
    ar: 'مدة حفظ سجل النظام وسجل الأمان قبل مسحهما. سجل التدقيق يُحفظ 10 سنوات ولا يُمسح أبداً. تقليل أي قيمة يحتاج تحققاً إضافياً ويرفع تنبيهاً حرجاً لمدراء النظام.',
  },
};
