/**
 * MSG-1 GAP-1 (voice messages): content-type check for a recorded voice note, by magic bytes like documents/sniff.ts.
 * The name and the type the browser sent are never trusted. A recording from Chrome or Edge is a WebM container (the shared sniff already knows it);
 * Firefox records Ogg, Safari records MP4/M4A. Wave and MP3 cover files recorded elsewhere. Anything else falls back to the shared sniff, which keeps
 * refusing programs, scripts and archives. The extension must still be on the Messaging "allowed file types" list (Settings > Connect > Messaging),
 * which is what turns the microphone button on.
 */
export interface VoiceSniff { ext: string; mime: string }

export const VOICE_EXTS = ['webm', 'ogg', 'm4a', 'mp3', 'wav'] as const;

const ascii = (b: Buffer, from: number, to: number): string => b.subarray(from, to).toString('latin1');

export function sniffVoice(data: Buffer): VoiceSniff | null {
  if (data.length < 12) return null;
  if (ascii(data, 0, 4) === 'OggS') return { ext: 'ogg', mime: 'audio/ogg' };
  if (ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 12) === 'WAVE') return { ext: 'wav', mime: 'audio/wav' };
  if (ascii(data, 4, 8) === 'ftyp' && ['m4a ', 'm4b ', 'mp42', 'isom', 'iso2', 'm4p '].includes(ascii(data, 8, 12).toLowerCase())) {
    // an MP4 recorded by the browser's audio recorder carries the audio brand or a plain mp42 and no video track; the shared sniff keeps mp4 for video
    if (ascii(data, 8, 12).toLowerCase().startsWith('m4')) return { ext: 'm4a', mime: 'audio/mp4' };
    return null;
  }
  if (ascii(data, 0, 3) === 'ID3' || (data[0] === 0xff && (data[1]! & 0xe0) === 0xe0)) return { ext: 'mp3', mime: 'audio/mpeg' };
  return null;
}
