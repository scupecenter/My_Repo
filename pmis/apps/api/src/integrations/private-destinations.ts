import { inCidr, parseAllowlistEntry, resolveWebhookUrl, type PinnedTransportOptions, type ResolvedWebhookUrl } from "./pinned-https";
import { isIP } from "node:net";
import { Logger } from "@nestjs/common";

const privateDestLog = new Logger("PrivateDestinations");

/**
 * INT-04 private destinations (Settings > Security, key
 * `security.private_destinations`): rows an admin approved for on-premise
 * systems. A row opens exactly its host/CIDR, optionally one port and named
 * connector kinds, until its expiry; metadata/link-local stay refused in
 * pinned-https under every row. Shape:
 * { rows: [{ host, port?, kinds?, ca_pem?, mtls_cert_pem?, mtls_key_enc?,
 * owner?, expires_at? }] } — mtls_key_enc is a secret-vault envelope
 * (makeVault(fileEnc).encrypt('security.private_destination_mtls', keyPem)),
 * never a plain private key in settings.
 */
export interface PrivateDestinationRow {
  host: string;
  port?: number;
  kinds?: string[];
  ca_pem?: string;
  mtls_cert_pem?: string;
  mtls_key_enc?: string;
  owner?: string;
  expires_at?: string;
}

export function privateDestinationRows(value: unknown): PrivateDestinationRow[] {
  const rows = (value as { rows?: unknown } | null)?.rows;
  if (!Array.isArray(rows)) return [];
  return rows.filter((r): r is PrivateDestinationRow =>
    Boolean(r) && typeof r === "object" && typeof (r as PrivateDestinationRow).host === "string"
    && parseAllowlistEntry((r as PrivateDestinationRow).host) !== null);
}

/** Transport options for one outbound call, or undefined when no row matches. */
export function privateDestinationTransport(
  value: unknown, rawUrl: string, kind: string, now = new Date(),
  openSealedKey?: (envelope: string) => string | null,
): PinnedTransportOptions | undefined {
  let u: URL;
  try { u = new URL(rawUrl); } catch { return undefined; }
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  const port = u.port ? Number(u.port) : 443;
  const matched = privateDestinationRows(value).filter((r) => {
    if (r.expires_at && Date.parse(r.expires_at) <= now.getTime()) return false;
    if (r.port !== undefined && r.port !== port) return false;
    if (r.kinds && r.kinds.length > 0 && !r.kinds.includes(kind)) return false;
    const e = parseAllowlistEntry(r.host);
    if (!e) return false;
    // CIDR rows match a name at resolve time in pinned-https; a literal
    // host must sit inside the CIDR (else an unrelated/expired literal
    // would inherit this row's CA/mTLS). Host rows must name this host.
    if ("cidr" in e) return isIP(host) === 0 || inCidr(host, e.cidr, e.prefix);
    return e.host === host;
  });
  if (matched.length === 0) return undefined;
  const ca = matched.find((r) => r.ca_pem)?.ca_pem;
  const mtlsRow = matched.find((r) => r.mtls_cert_pem && r.mtls_key_enc);
  let mtls: PinnedTransportOptions['mtls'];
  if (mtlsRow && openSealedKey) {
    const key = openSealedKey(mtlsRow.mtls_key_enc as string);
    if (key) mtls = { cert: mtlsRow.mtls_cert_pem as string, key, ca };
  }
  return {
    allowPrivateHosts: matched.map((r) => r.host),
    ca,
    ...(mtls ? { mtls } : {}),
  };
}

/** Where a caller reads the setting value and opens a sealed mTLS key. */
export interface PrivateDestinationSource {
  read: () => Promise<unknown>;
  openSealedKey?: (envelope: string) => string | null;
}

/** Load the setting through the caller's own door and resolve the transport
 * for one URL/kind. A failed read means no private opening (public-only). */
export async function loadPrivateDestinationTransport(
  source: PrivateDestinationSource | undefined, rawUrl: string, kind: string,
): Promise<PinnedTransportOptions | undefined> {
  if (!source) return undefined;
  const value = await source.read().catch((e: unknown) => {
    // Fail closed (no private opening) but never silent: the operator sees why.
    privateDestLog.warn(`private destinations read failed, staying public-only: ${e instanceof Error ? e.message : "error"}`);
    return undefined;
  });
  return privateDestinationTransport(value, rawUrl, kind, new Date(), source.openSealedKey);
}

/** Exact host/CIDR entries an admin approved for one kind (mail hosts: the
 * MAIL_HOST_ALLOWLIST replacement). Expired rows never count. */
export function privateDestinationHostsForKind(value: unknown, kind: string, now = new Date()): string[] {
  return privateDestinationRows(value)
    .filter((r) => !(r.expires_at && Date.parse(r.expires_at) <= now.getTime()))
    .filter((r) => !r.kinds || r.kinds.length === 0 || r.kinds.includes(kind))
    .map((r) => r.host.toLowerCase());
}

export interface PrivateDestinationReadiness {
  kind: string;
  rows: number;
  active_rows: number;
  expired_rows: number;
  with_ca: number;
  with_mtls: number;
  /** Named remainder: no LiveKit/OSS caller carrier in this PR; LAN proof
   * needs a live on-premise endpoint, never faked from row presence. */
  blockers: string[];
}

/** INT-04: per-kind readiness from stored rows only (no network call). */
export function privateDestinationReadiness(
  value: unknown, kinds: readonly string[], now = new Date(),
): PrivateDestinationReadiness[] {
  const rows = privateDestinationRows(value);
  return kinds.map((kind) => {
    const mine = rows.filter((r) => !r.kinds || r.kinds.length === 0 || r.kinds.includes(kind));
    const active = mine.filter((r) => !(r.expires_at && Date.parse(r.expires_at) <= now.getTime()));
    const blockers: string[] = [];
    if (active.length === 0) blockers.push('no_active_row');
    if (kind === 'livekit' || kind === 'oss') blockers.push('caller_carrier_absent', 'lan_acceptance_not_run');
    return {
      kind, rows: mine.length, active_rows: active.length,
      expired_rows: mine.length - active.length,
      with_ca: active.filter((r) => r.ca_pem).length,
      with_mtls: active.filter((r) => r.mtls_cert_pem && r.mtls_key_enc).length,
      blockers,
    };
  });
}


/** CON-08: resolve public first; only a refused address consults the admin
 * rows for this kind. Metadata/link-local stay refused either way. */
export async function resolvePrivateAware(
  url: string, kind: string, source: PrivateDestinationSource | undefined,
): Promise<{ resolved: { target: ResolvedWebhookUrl } | { error: string }; transport?: PinnedTransportOptions }> {
  const first = await resolveWebhookUrl(url);
  if (!("error" in first)) return { resolved: first };
  const transport = await loadPrivateDestinationTransport(source, url, kind);
  if (!transport) return { resolved: first };
  return { resolved: await resolveWebhookUrl(url, transport), transport };
}

/** Source reading security.private_destinations through a caller's SQL rows fn. */
export function privateDestinationSource(
  rows: (sql: string) => Promise<{ value: unknown }[]>,
  openSealedKey?: (envelope: string) => string | null,
): PrivateDestinationSource {
  return {
    read: async () => (await rows(
      "SELECT value FROM settings WHERE key = 'security.private_destinations'").catch(() => []))[0]?.value,
    openSealedKey,
  };
}
