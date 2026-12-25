/**
 * Input aliases for the two registers renamed in migration 7500 (gecol -> grid_power, hlc -> optical_fiber).
 * Old clients, saved links and scripts may still send the old names. They are accepted as INPUT only: the route, the query value or the
 * body value is rewritten to the new name before routing, and nothing in a response or in storage uses the old name again.
 * Historical audit rows keep their old values; their readers accept both (see audit filters).
 */
const CODE: Record<string, string> = { gecol: 'grid_power', hlc: 'optical_fiber' };
const SCOPE: Record<string, string> = { GECOL: 'GRID_POWER', HLC: 'OPTICAL_FIBER' };
const ROUTES: [RegExp, string][] = [
  [/\/registers\/(gecol|hlc)(?=\/|\?|$)/, ''],
  [/\/settings\/gecol-order-warnings(?=\/|\?|$)/, '/settings/grid-power-order-warnings'],
  [/\/reports\/gecol-hlc-counts(?=\/|\?|$)/, '/reports/grid-power-optical-fiber-counts'],
];

export function aliasUrl(url: string): string {
  let out = url;
  out = out.replace(/\/registers\/(gecol|hlc)(?=\/|\?|$)/, (_m, k: string) => `/registers/${CODE[k]}`);
  for (const [rx, to] of ROUTES.slice(1)) out = out.replace(rx, to);
  // query values: register_key=gecol, scope=HLC
  out = out.replace(/([?&](?:register_key|register|scope)=)(gecol|hlc|GECOL|HLC)(?=&|$)/g, (_m, p: string, v: string) => `${p}${v === v.toLowerCase() ? CODE[v] : SCOPE[v]}`);
  return out;
}

export function aliasBody(body: unknown): void {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;
  const b = body as Record<string, unknown>;
  if (typeof b.register_key === 'string' && CODE[b.register_key]) b.register_key = CODE[b.register_key];
  if (typeof b.scope === 'string' && SCOPE[b.scope]) b.scope = SCOPE[b.scope];
  if (b.data && typeof b.data === 'object' && !Array.isArray(b.data)) {
    const d = b.data as Record<string, unknown>;
    if (typeof d.scope === 'string' && SCOPE[d.scope]) d.scope = SCOPE[d.scope];
  }
}

export function legacyRegisterNames(req: { url: string; originalUrl?: string; body?: unknown }, _res: unknown, next: () => void): void {
  const u = aliasUrl(req.url);
  if (u !== req.url) {
    req.url = u;
    if (req.originalUrl !== undefined) req.originalUrl = aliasUrl(req.originalUrl);
  }
  aliasBody(req.body);
  next();
}
