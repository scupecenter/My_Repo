import { parseAllowlistEntry, type PinnedTransportOptions } from "./pinned-https";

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
    // CIDR rows match at resolve time in pinned-https; host rows must name this host.
    return "cidr" in e || e.host === host;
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
