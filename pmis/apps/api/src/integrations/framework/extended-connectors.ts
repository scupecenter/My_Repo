// CON-13: extended connector catalogue and protocol tests. Pure
// mirrors of the SQL doors: one card each, same form and gate, a
// connector enables only after its protocol test passes, secrets are
// references only, and external sending ships OFF.

export interface ConnectorKind {
  kind: string; protocol: string; direction: string;
  requiredFields: string[]; probePath: string;
}

export const CONNECTOR_KINDS: ConnectorKind[] = [
  { kind: 'gis_server', protocol: 'WMS/WFS', direction: 'two_way', requiredFields: ['base_url', 'layer'], probePath: '?service=WMS&request=GetCapabilities' },
  { kind: 'cmdb_tmf', protocol: 'TMF638/639 REST', direction: 'two_way', requiredFields: ['base_url', 'resource_path'], probePath: '/tmf-api/serviceInventory/v4/service' },
  { kind: 'netconf_gnmi', protocol: 'NETCONF/gNMI', direction: 'inbound', requiredFields: ['host', 'port', 'username'], probePath: 'netconf:hello' },
  { kind: 'tr069_cpe', protocol: 'TR-069 CWMP', direction: 'two_way', requiredFields: ['acs_url'], probePath: '/cwmp' },
  { kind: 'tower_power', protocol: 'Modbus/SNMP', direction: 'inbound', requiredFields: ['host', 'protocol', 'registers'], probePath: 'modbus:read-holding-registers' },
  { kind: 'hr_system', protocol: 'REST', direction: 'inbound', requiredFields: ['base_url', 'employees_path'], probePath: '/employees?limit=1' },
  { kind: 'attendance_devices', protocol: 'file/API import', direction: 'inbound', requiredFields: ['source'], probePath: '/attendance/ping' },
  { kind: 'tsa_signing', protocol: 'RFC 3161 TSA', direction: 'outbound', requiredFields: ['tsa_url', 'policy', 'ca_ref'], probePath: '/tsa' },
  { kind: 'national_id', protocol: 'OIDC/SAML', direction: 'inbound', requiredFields: ['issuer', 'client_id', 'attribute_map'], probePath: '/.well-known/openid-configuration' },
  { kind: 'alert_intake', protocol: 'webhook', direction: 'inbound', requiredFields: ['source', 'secret_ref'], probePath: '/alerts/intake' },
  { kind: 'label_printer', protocol: 'ZPL/TCP', direction: 'outbound', requiredFields: ['host', 'port', 'destination'], probePath: 'zpl:^XA^XZ' },
  { kind: 'crm_billing', protocol: 'generic object map', direction: 'outbound', requiredFields: ['base_url', 'object_map'], probePath: '/objects/ping' },
];

export function kindOf(kind: string): ConnectorKind | null {
  return CONNECTOR_KINDS.find((k) => k.kind === kind) ?? null;
}

export function missingFields(
  kind: string, config: Record<string, unknown>,
): string[] {
  const def = kindOf(kind);
  if (!def) return ['kind'];
  return def.requiredFields.filter(
    (f) => config[f] === undefined || config[f] === null || config[f] === '');
}

export function hasPlainSecret(config: Record<string, unknown>): boolean {
  return ['password', 'secret', 'api_key'].some((k) => k in config);
}

export interface ProtocolProbe {
  kind: string; protocol: string; target: string; ok: boolean; detail: string;
}

/** Protocol test with an injected transport: each kind probes its own
 * protocol target; missing required fields fail before any probe. */
export async function runProtocolTest(
  kind: string, config: Record<string, unknown>,
  transport: (target: string) => Promise<{ ok: boolean; detail: string }>,
): Promise<ProtocolProbe> {
  const def = kindOf(kind);
  if (!def) return { kind, protocol: '', target: '', ok: false, detail: 'unknown kind' };
  const missing = missingFields(kind, config);
  if (missing.length > 0) {
    return { kind, protocol: def.protocol, target: def.probePath,
      ok: false, detail: `missing ${missing.join(',')}` };
  }
  if (hasPlainSecret(config)) {
    return { kind, protocol: def.protocol, target: def.probePath,
      ok: false, detail: 'secret must be a reference' };
  }
  const base = String(config.base_url ?? config.acs_url ?? config.tsa_url
    ?? config.issuer ?? config.host ?? '');
  const target = `${base}${def.probePath}`;
  const res = await transport(target);
  return { kind, protocol: def.protocol, target, ok: res.ok, detail: res.detail };
}

export function canEnable(state: string, lastTestOk: boolean | null): boolean {
  return lastTestOk === true && state !== 'enabled';
}
