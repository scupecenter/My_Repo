/**
 * C1-16 (migration 10323): the pure rendering of a company-contact notice.
 * A notice is notice-only: the report name, the as-of time and the sender's
 * note — no figures and no file — in Arabic and English, through the same
 * mail policy as R1-5. Times are Libya time (Africa/Tripoli).
 */

export interface ContactNoticeInput {
  report_name: string;
  as_of: Date | string;
  note?: string;
  /** '[TEST] ' prefix marker for a test send, empty for a bulk send. */
  test?: boolean;
}

export function asOfLibya(asOf: Date | string): string {
  const d = typeof asOf === 'string' ? new Date(asOf) : asOf;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Tripoli', dateStyle: 'medium', timeStyle: 'short',
  }).format(d);
}

export function renderContactNotice(input: ContactNoticeInput): { subject_en: string; subject_ar: string; text_en: string; text_ar: string } {
  const when = asOfLibya(input.as_of);
  const mark = input.test ? '[TEST] ' : '';
  const noteEn = input.note?.trim() ? `\nNote from the sender: ${input.note.trim()}` : '';
  const noteAr = input.note?.trim() ? `\nملاحظة المرسل: ${input.note.trim()}` : '';
  return {
    subject_en: `${mark}Report notification: ${input.report_name}`,
    subject_ar: `${mark}إشعار تقرير: ${input.report_name}`,
    text_en: `A new report is available: ${input.report_name}.\nAs of: ${when}.${noteEn}\n\nThis is a notification only. Open the report in the system to see it.`,
    text_ar: `تقرير جديد متاح: ${input.report_name}.\nكما في: ${when}.${noteAr}\n\nهذا إشعار فقط. افتح التقرير في النظام لعرضه.`,
  };
}

/** The sender summary line ("sent to 3 contacts, failed 1"). */
export function summaryLine(sent: number, failed: number, pending: number, locale: 'en' | 'ar' = 'en'): string {
  if (locale === 'ar') return `أُرسل الإشعار إلى ${sent} جهات، فشل ${failed}، في الانتظار ${pending}`;
  return `Notification sent to ${sent} contacts, failed ${failed}, pending ${pending}`;
}
