/** N-073: the text of a site summary for a message, and the link that opens the person's own WhatsApp with it. Built in the browser; the server sends nothing. */
export type SiteShareInput = { code: string; name: string; nameAr?: string | null; region?: string; scenario?: string; status: string; done?: number; total?: number; url: string };

export function siteSummaryText(s: SiteShareInput, progress?: string): string {
  const lines = [`${s.code} ${s.name}`.trim()];
  if (s.nameAr) lines.push(s.nameAr);
  const meta = [s.region, s.scenario].filter(Boolean).join(' · ');
  if (meta) lines.push(meta);
  lines.push(s.status + (progress ? ` · ${progress}` : ''));
  lines.push(s.url);
  return lines.join('\n');
}

export const whatsappUrl = (text: string): string => `https://wa.me/?text=${encodeURIComponent(text)}`;
