/**
 * CON-15: the local and external speech providers behind Settings > Screens > Voice.
 * One OpenAI-compatible transcription contract for both: POST multipart/form-data
 * (file, model, language) to the configured URL, answer JSON { text }.
 * The sealed key is referenced by name only; the plain key never enters settings,
 * the database or a response. External sending ships OFF: the provider runs only
 * when voice.provider.enabled is on, and an external provider additionally needs
 * the data-residency acknowledgement recorded in the same setting.
 */
export type VoiceProviderKind = 'browser' | 'local' | 'external';
export type DataResidency = 'in_country_only' | 'external_allowed';

export interface VoiceProviderConfig {
  provider: VoiceProviderKind;
  provider_url: string;
  provider_model: string;
  provider_key_ref: string;
  provider_language: string;
  data_residency: DataResidency;
}

export interface ProviderTransportResult { status: number; body: string }
export type ProviderTransport = (req: {
  url: string; headers: Record<string, string>; body: Buffer;
}) => Promise<ProviderTransportResult>;

export const VOICE_TRANSCRIBE_JOB = 'voice_transcribe';

export function providerConfigOf(cfg: Record<string, unknown>): VoiceProviderConfig {
  const kind = cfg.provider === 'local' || cfg.provider === 'external' ? cfg.provider : 'browser';
  return {
    provider: kind,
    provider_url: typeof cfg.provider_url === 'string' ? cfg.provider_url : '',
    provider_model: typeof cfg.provider_model === 'string' ? cfg.provider_model : '',
    provider_key_ref: typeof cfg.provider_key_ref === 'string' ? cfg.provider_key_ref : '',
    provider_language: typeof cfg.provider_language === 'string' && cfg.provider_language ? cfg.provider_language : 'auto',
    data_residency: cfg.data_residency === 'external_allowed' ? 'external_allowed' : 'in_country_only',
  };
}

/** Every field error of a provider configuration; empty means it may be saved and used. */
export function validateProviderConfig(c: VoiceProviderConfig): string[] {
  const errors: string[] = [];
  if (c.provider === 'browser') return errors;
  let url: URL | null = null;
  try { url = new URL(c.provider_url); } catch { errors.push('provider_url is not a URL'); }
  if (url) {
    if (url.username || url.password) errors.push('provider_url must not carry credentials');
    if (c.provider === 'external' && url.protocol !== 'https:') errors.push('an external provider URL must be https');
    if (c.provider === 'local' && url.protocol !== 'https:' && url.protocol !== 'http:') {
      errors.push('a local provider URL must be http or https');
    }
  }
  if (!c.provider_model.trim()) errors.push('provider_model is required');
  if (c.provider === 'external') {
    if (!c.provider_key_ref.trim()) errors.push('provider_key_ref is required for an external provider');
    if (c.data_residency !== 'external_allowed') {
      errors.push('data_residency must be external_allowed before audio leaves the installation');
    }
  }
  if (c.provider_key_ref && !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(c.provider_key_ref)) {
    errors.push('provider_key_ref is a sealed-key reference name, never the key itself');
  }
  if (!/^(auto|[a-z]{2}(-[A-Z]{2})?)$/.test(c.provider_language)) {
    errors.push('provider_language is auto or a language tag like ar-LY');
  }
  return errors;
}

/** The gate every transcription passes: switch on, provider configured, residency honoured. */
export function providerGate(
  c: VoiceProviderConfig, switches: { enabled: boolean; external_send_enabled: boolean },
): { ok: true } | { ok: false; reason: string } {
  if (c.provider === 'browser') return { ok: false, reason: 'the browser provider transcribes in the browser, not on the server' };
  if (!switches.enabled) return { ok: false, reason: 'voice.provider is off in Settings' };
  if (c.provider === 'external' && !switches.external_send_enabled) {
    return { ok: false, reason: 'external sending is off in Settings' };
  }
  const errors = validateProviderConfig(c);
  if (errors.length) return { ok: false, reason: errors.join('; ') };
  return { ok: true };
}

const BOUNDARY = '----voice-transcribe-boundary';

/** The multipart body of one transcription request (file, model, language). */
export function buildTranscriptionBody(
  c: VoiceProviderConfig, audio: Buffer, mime: string, filename: string,
): { headers: Record<string, string>; body: Buffer } {
  const head = Buffer.from(
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="model"\r\n\r\n${c.provider_model}\r\n` +
    (c.provider_language !== 'auto'
      ? `--${BOUNDARY}\r\nContent-Disposition: form-data; name="language"\r\n\r\n${c.provider_language}\r\n`
      : '') +
    `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
    `Content-Type: ${mime}\r\n\r\n`, 'utf8');
  const tail = Buffer.from(`\r\n--${BOUNDARY}--\r\n`, 'utf8');
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
    body: Buffer.concat([head, audio, tail]),
  };
}

/** The transcript of a provider answer; a non-200 or a body without text is an error, never an empty transcript. */
export function parseTranscriptionResponse(status: number, body: string): string {
  if (status < 200 || status >= 300) throw new Error(`voice provider answered ${status}`);
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { throw new Error('voice provider answer is not JSON'); }
  const text = (parsed as { text?: unknown }).text;
  if (typeof text !== 'string') throw new Error('voice provider answer carries no text');
  return text.trim();
}

/** A half-second of silence as a WAV file: the short sample the Settings test sends. */
export function sampleWav(): Buffer {
  const rate = 16000; const samples = rate / 2; const data = samples * 2;
  const buf = Buffer.alloc(44 + data);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + data, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(data, 40);
  return buf;
}

/**
 * One transcription through the injected transport. The service injects the pinned-HTTPS
 * transport; tests inject a recording transport, so a voice note gets a transcript
 * without a browser and without a network.
 */
export async function transcribeWithProvider(
  c: VoiceProviderConfig, audio: Buffer, mime: string, filename: string,
  transport: ProviderTransport, sealedKey: string | null,
): Promise<string> {
  const { headers, body } = buildTranscriptionBody(c, audio, mime, filename);
  if (sealedKey) headers.authorization = `Bearer ${sealedKey}`;
  const res = await transport({ url: c.provider_url, headers, body });
  return parseTranscriptionResponse(res.status, res.body);
}
