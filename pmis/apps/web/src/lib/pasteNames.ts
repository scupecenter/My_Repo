/**
 * DI-10: names out of pasted free text or an e-mail body (Settings > Template mapping > Review queue). Pure, no server call: the names then go through the same
 * staging as a typed list (match engine, queue, nothing linked). One name per line, or several separated by ; , tab or " | ". Quoted reply lines (>), bullets,
 * numbering, a trailing " - note" or "(note)", greetings and everything after a signature line are dropped. Order kept, repeats removed (case and spacing ignored).
 */
const STOP = /^(--+|__+|regards|best regards|kind regards|thanks|thank you|sent from my|from:|to:|cc:|subject:|date:|sent:)/i;
const GREETING = /^(hi|hello|dear|salam|مرحبا|السلام عليكم)\b/i;
export const PASTE_MAX = 500;

export function parsePastedNames(text: string, max = PASTE_MAX): { names: string[]; dropped: number } {
  const seen = new Set<string>();
  const names: string[] = [];
  let dropped = 0;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    let line = raw.trim();
    if (!line) continue;
    if (line.startsWith('>')) { dropped++; continue; }
    if (STOP.test(line) && /^(--+|__+|regards|best regards|kind regards|thanks|thank you|sent from my)/i.test(line)) break;
    if (STOP.test(line) || GREETING.test(line)) { dropped++; continue; }
    line = line.replace(/^\s*(?:[-*\u2022\u25cf]|\d{1,3}[.)])\s+/, '');
    for (let part of line.split(/\s*[;\t\u061b]\s*|\s+\|\s+|,\s+/)) {
      part = part.replace(/\s+[-\u2013]\s+.*$/, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();
      if (part.length < 2 || part.length > 200) { if (part) dropped++; continue; }
      const k = part.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      names.push(part);
    }
  }
  if (names.length > max) { dropped += names.length - max; names.length = max; }
  return { names, dropped };
}
