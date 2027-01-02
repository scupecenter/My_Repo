/**
 * N-067: a checklist as a form template. The Form templates screen (library form templates: versions, approval, numbering, the task code that
 * triggers the form) already makes a document from an HTML file with `{{placeholders}}`; this builds that file from a plain list of items, so a
 * checklist for a stage or a visit type is one more form template and nothing else is new. The document shows the site, the number and date, each
 * item with an empty box, and a line for the name and signature.
 */
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The items of a text area: one per line, blank lines dropped, a leading dash, bullet or box mark removed. */
export function parseChecklistItems(text: string): string[] {
  return text.split('\n').map((l) => l.replace(/^\s*(?:[-*\u2022]|\[\s?\]|\u2610)\s*/, '').trim()).filter(Boolean);
}

/** The placeholders the generated file uses and the bindings that fill them from the site. */
export const CHECKLIST_BINDINGS: Record<string, string> = { site_code: 'site.code', site_name: 'site.name' };

export function checklistHtml(title: string, items: string[], opts: { rtl?: boolean } = {}): string {
  const dir = opts.rtl ? 'rtl' : 'ltr';
  const rows = items.map((x, i) => `<tr><td class="n">${i + 1}</td><td class="b">&#9744;</td><td>${esc(x)}</td><td class="r"></td></tr>`).join('\n');
  return `<!doctype html>
<html lang="${opts.rtl ? 'ar' : 'en'}" dir="${dir}"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:sans-serif;margin:24px}h1{font-size:20px}table{border-collapse:collapse;width:100%}td{border:1px solid #888;padding:6px;vertical-align:top}.n{width:32px;text-align:center}.b{width:32px;text-align:center;font-size:18px}.r{width:30%}.meta td{border:0;padding:2px 6px}.sig{margin-top:32px}</style></head>
<body><h1>${esc(title)}</h1>
<table class="meta"><tr><td>${opts.rtl ? 'الموقع' : 'Site'}: {{site_code}} {{site_name}}</td></tr></table>
<table>
${rows}
</table>
<p class="sig">${opts.rtl ? 'الاسم والتوقيع' : 'Name and signature'}: ______________________ &nbsp; ${opts.rtl ? 'التاريخ' : 'Date'}: ____________</p>
</body></html>
`;
}
