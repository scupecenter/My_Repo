import type { AuthContext } from './auth.types';

/**
 * The one door other modules use to take a report or report-pack snapshot
 * (share links, Master item 179), bound to the Report Center services in
 * reports/reports.providers.ts. Callers depend on this contract in common/,
 * never on the reports module itself (module cycle ratchet, item 12). The
 * snapshot is taken under the caller's own grants exactly as the report run
 * itself checks them; this port adds no permission of its own.
 */
export abstract class ReportSnapshotPort {
  /** The report definition for a key, or undefined when the key is unknown. */
  abstract resolveReportDef(key: string): Promise<unknown>;
  /** Run one report as the caller and answer its result. */
  abstract run(auth: AuthContext, key: string, raw: unknown): Promise<unknown>;
  /** Run one report pack as the caller and answer its result. */
  abstract runPack(auth: AuthContext, id: string): Promise<unknown>;
}
