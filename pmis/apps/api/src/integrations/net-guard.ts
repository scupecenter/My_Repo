import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

/**
 * Outbound connections to an address the system does not control (a webhook, a chat webhook, a push service) are checked twice: the host is
 * checked before the call, and the connection itself resolves the name, applies the same address rule to every answer and
 * connects to an address it has just checked. The second step closes the gap between the check and the connection (DNS
 * rebinding), which a check before `fetch` cannot. A literal address never reaches the lookup (Node connects to it
 * directly), so a literal host is checked against the rule before connecting, in `postGuarded` and in the agent alike.
 * A redirect is never followed.
 */
export type AddressRule = (address: string) => boolean;

type LookupCb = (err: Error | null, address?: string | LookupAddress[], family?: number) => void;

const bareHost = (host: string): string => host.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");

/** The host is a literal address the rule refuses. Node skips DNS for a literal host, so this is the only check it gets. */
function literalRefused(host: string, allowed: AddressRule): boolean {
  const h = bareHost(host);
  return isIP(h) !== 0 && !allowed(h);
}

/** A `lookup` for http(s).request or an https.Agent: refuses the connection when any answer fails the rule. */
export function guardedLookup(allowed: AddressRule) {
  return (hostname: string, options: { all?: boolean; family?: number } | undefined, cb: LookupCb): void => {
    const family = isIP(bareHost(hostname));
    if (family !== 0) {
      if (!allowed(bareHost(hostname))) return cb(new Error("address not allowed"));
      return options?.all ? cb(null, [{ address: bareHost(hostname), family }]) : cb(null, bareHost(hostname), family);
    }
    dnsLookup(hostname, { all: true, family: options?.family ?? 0 }, (err, all) => {
      if (err) return cb(err);
      if (all.length === 0 || all.some((a) => !allowed(a.address))) return cb(new Error("address not allowed"));
      if (options?.all) return cb(null, all);
      cb(null, all[0]!.address, all[0]!.family);
    });
  };
}

/** The host part of a URL is a literal address or a well-known internal name that the rule refuses (no DNS needed, safe to run at save time). */
export function staticHostRefused(rawUrl: string, allowed: AddressRule): string | null {
  let u: URL;
  try { u = new URL(rawUrl); } catch { return "not a URL"; }
  const host = bareHost(u.hostname);
  if (isIP(host)) return allowed(host) ? null : "address not allowed";
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return "address not allowed";
  return null;
}

/** An https.Agent whose connections use the guarded lookup (for libraries that take an `agent`, such as web-push). A literal host bypasses the lookup, so it is refused here, before any socket opens. */
export function guardedHttpsAgent(allowed: AddressRule): https.Agent {
  const agent = new https.Agent({ lookup: guardedLookup(allowed) as never, keepAlive: false });
  const createConnection = agent.createConnection.bind(agent);
  agent.createConnection = ((options: { host?: string; hostname?: string }, cb?: (err: Error | null, socket?: unknown) => void) => {
    if (literalRefused(String(options.host ?? options.hostname ?? ""), allowed)) {
      const err = new Error("address not allowed");
      if (cb) { cb(err); return undefined; }
      throw err;
    }
    return createConnection(options as never, cb as never);
  }) as never;
  return agent;
}

/** One POST with the guarded lookup; resolves with the status code and drains the answer. Rejects on a connection error or timeout. Never follows a redirect. */
export function postGuarded(url: string, headers: Record<string, string>, body: string, timeoutMs: number, allowed: AddressRule): Promise<{ status: number }> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return reject(new Error("address not allowed"));
    if (literalRefused(u.hostname, allowed)) return reject(new Error("address not allowed"));
    const rq = (u.protocol === "https:" ? https : http).request(u, {
      method: "POST", agent: false, lookup: guardedLookup(allowed) as never, timeout: timeoutMs,
      headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
    }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode ?? 0 }));
      res.on("error", reject);
    });
    rq.on("timeout", () => rq.destroy(Object.assign(new Error("timeout"), { name: "TimeoutError" })));
    rq.on("error", reject);
    rq.end(body);
  });
}
