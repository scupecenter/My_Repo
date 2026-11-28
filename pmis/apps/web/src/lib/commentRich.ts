/** Helpers of the comment box: slash commands, a reply quote and previews of links that point inside this workspace. Pure text, no server call. */

export interface SlashCommand { cmd: string; key: string; text: (today: string) => string }
/** The slash commands; the label of each is the i18n key `slash.<cmd>`. */
export const SLASH_COMMANDS: SlashCommand[] = [
  { cmd: 'date', key: 'slash.date', text: (d) => d },
  { cmd: 'ack', key: 'slash.ack', text: () => 'Acknowledged. ' },
  { cmd: 'done', key: 'slash.done', text: () => 'Done: ' },
  { cmd: 'blocked', key: 'slash.blocked', text: () => 'Blocked: ' },
  { cmd: 'review', key: 'slash.review', text: () => 'Please review: ' },
  { cmd: 'followup', key: 'slash.followup', text: (d) => `Follow up on ${d}: ` },
];

/** The word after a leading slash when the whole box holds only that word, else null. */
export function slashQuery(text: string): string | null {
  const m = /^\/([a-z]{0,12})$/.exec(text);
  return m ? (m[1] as string) : null;
}
export function slashOptions(text: string): SlashCommand[] {
  const q = slashQuery(text);
  return q === null ? [] : SLASH_COMMANDS.filter((c) => c.cmd.startsWith(q));
}

const EXCERPT = 80;
/** The first line of a reply: who is answered and the start of what they wrote (a quote never nests: its own quote is dropped first). */
export function replyPrefix(author: string, body: string): string {
  const plain = splitQuote(body).rest.replace(/\s+/g, ' ').trim();
  const ex = plain.length > EXCERPT ? `${plain.slice(0, EXCERPT - 1)}…` : plain;
  return `> ${author}: ${ex}\n`;
}
export function splitQuote(text: string): { quote: string | null; rest: string } {
  const m = /^> ([^\n]*)\n([\s\S]*)$/.exec(text);
  return m ? { quote: m[1] as string, rest: m[2] as string } : { quote: null, rest: text };
}

export interface LinkPart { text: string; href?: string; label?: string }
const SEG: Record<string, string> = { sites: 'Site', registers: 'Register', tasks: 'Task', projects: 'Project', reports: 'Report', plans: 'Plan' };
const title = (s: string) => s.replace(/[-_]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
/** A link that stays inside this workspace (a path, or an address on the same origin) becomes a preview chip; any other text, other sites included, stays text. */
export function splitLinks(text: string, origin: string): LinkPart[] {
  const out: LinkPart[] = [];
  let last = 0;
  for (const m of text.matchAll(/(^|[\s(])((?:https?:\/\/[^\s)]+)|(?:\/[a-z][a-z-]*(?:\/[A-Za-z0-9_.-]+)+))/g)) {
    const raw = m[2] as string;
    let path = raw;
    if (/^https?:/.test(raw)) {
      if (!raw.startsWith(`${origin}/`)) continue;
      path = raw.slice(origin.length);
    }
    const segs = path.split(/[?#]/)[0]!.split('/').filter(Boolean);
    if (segs.length < 2) continue;
    const start = (m.index ?? 0) + (m[1] as string).length;
    if (start > last) out.push({ text: text.slice(last, start) });
    out.push({ text: raw, href: path, label: `${SEG[segs[0] as string] ?? title(segs[0] as string)} · ${decodeURIComponent(segs[segs.length - 1] as string)}` });
    last = start + raw.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
