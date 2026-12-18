/**
 * C1-10 (migration 10301): the header/logo preview. It renders the header exactly as the export does —
 * the same A4 header block the PDF renderer prints — from the proposed text and the workspace logo, without
 * writing anything. The logo comes from Settings > Identity (`ui_assets`, key `logo`); when none is enabled
 * the header renders without it.
 */

export interface HeaderPreviewInput {
  header_text_en: string;
  header_text_ar: string;
  /** 'en' | 'ar': which language the preview shows first; both texts are always rendered. */
  mail_language: 'en' | 'ar';
  format: 'xlsx' | 'pdf';
}

export interface HeaderLogo {
  present: boolean;
  /** The served logo URL, with its version for the cache (`/ui/assets/logo?v=<version>`). */
  url: string | null;
}

export function escapeHeaderHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** The A4 header block: logo at the start, then the header line in both languages (the export prints both). */
export function renderReportHeaderHtml(input: HeaderPreviewInput, logo: HeaderLogo): string {
  const en = escapeHeaderHtml(input.header_text_en.trim());
  const ar = escapeHeaderHtml(input.header_text_ar.trim());
  const first = input.mail_language === 'ar' ? ar : en;
  const second = input.mail_language === 'ar' ? en : ar;
  const logoImg = logo.present && logo.url ? `<img src="${escapeHeaderHtml(logo.url)}" alt="" style="height:36px;max-width:180px;object-fit:contain" />` : '';
  return `<div style="display:flex;align-items:center;gap:12px;border-bottom:2px solid #222;padding:8px 0;font-family:sans-serif">` +
    `${logoImg}<div><div style="font-size:14pt;font-weight:700">${first || '&nbsp;'}</div>` +
    `${second ? `<div style="font-size:10pt;color:#555" dir="auto">${second}</div>` : ''}` +
    `<div style="font-size:8pt;color:#888">Report export · ${input.format.toUpperCase()} · A4</div></div></div>`;
}
