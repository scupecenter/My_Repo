/**
 * Voice notes: the audio type is decided from the bytes, never from the name or the content type the browser sent (the same rule as documents/sniff.ts).
 * Accepted: what a phone or a browser records: webm (Chrome, Firefox, Android), m4a (Safari, iOS), ogg, wav, mp3. Anything else, including video and scripts, is refused.
 */
export type VoiceSniff = { ok: true; mime: 'audio/webm' | 'audio/mp4' | 'audio/ogg' | 'audio/wav' | 'audio/mpeg'; ext: 'webm' | 'm4a' | 'ogg' | 'wav' | 'mp3' } | { ok: false; detail: string };

const at = (b: Buffer, sig: number[], from = 0): boolean => b.length >= from + sig.length && sig.every((x, i) => b[from + i] === x);
const ascii = (b: Buffer, from: number, to: number): string => b.subarray(from, to).toString('latin1');

export function sniffAudio(b: Buffer): VoiceSniff {
  if (b.length < 12) return { ok: false, detail: 'The recording is empty or too short.' };
  if (at(b, [0x1a, 0x45, 0xdf, 0xa3])) {
    // EBML: a webm container. A recording from the microphone has no video track.
    const head = b.subarray(0, Math.min(b.length, 4096)).toString('latin1');
    if (head.includes('V_VP8') || head.includes('V_VP9') || head.includes('V_AV1') || head.includes('V_MPEG4')) return { ok: false, detail: 'This file has a video track. Send an audio recording.' };
    return { ok: true, mime: 'audio/webm', ext: 'webm' };
  }
  if (ascii(b, 4, 8) === 'ftyp') {
    const brand = ascii(b, 8, 12);
    if (brand === 'M4A ' || brand === 'M4B ' || brand === 'mp42' || brand === 'isom' || brand === 'iso2' || brand === 'dash') {
      const head = b.subarray(0, Math.min(b.length, 8192)).toString('latin1');
      if (head.includes('vide') || head.includes('avc1') || head.includes('hvc1')) return { ok: false, detail: 'This file has a video track. Send an audio recording.' };
      return { ok: true, mime: 'audio/mp4', ext: 'm4a' };
    }
    return { ok: false, detail: 'This file type is not an audio recording.' };
  }
  if (ascii(b, 0, 4) === 'OggS') return { ok: true, mime: 'audio/ogg', ext: 'ogg' };
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WAVE') return { ok: true, mime: 'audio/wav', ext: 'wav' };
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0 && ((b[1] ?? 0) & 0x06) !== 0)) return { ok: true, mime: 'audio/mpeg', ext: 'mp3' };
  return { ok: false, detail: 'This file type is not an audio recording. Send webm, m4a, ogg, wav or mp3.' };
}

/** The bytes a Range header asks for (one range only). Safari plays an audio file only when the server answers ranges. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start: number;
  let end: number;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return 'invalid';
  return { start, end };
}
