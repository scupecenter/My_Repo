/**
 * Point 27: proof that a storage-driver change request was really applied.
 * Marking a request applied is accepted only when the live start-up
 * configuration already is the requested target (same driver, and for S3 the
 * same endpoint, bucket and region; for local disk the same directory), so a
 * request can never be closed as applied while the server still runs the old
 * store. Comparison ignores a trailing slash and surrounding space only.
 */
export interface LiveStorage {
  driver: 'local' | 's3';
  endpoint: string | null;
  bucket: string | null;
  region: string | null;
  localDir: string;
}
export interface RequestedStorage {
  requested_driver: 'local' | 's3';
  endpoint: string | null;
  bucket: string | null;
  region: string | null;
  local_dir: string | null;
}

const norm = (v: string | null | undefined): string => (v ?? '').trim().replace(/\/+$/, '');

export function liveMatchesStorageRequest(live: LiveStorage, req: RequestedStorage): boolean {
  if (live.driver !== req.requested_driver) return false;
  if (req.requested_driver === 'local') {
    return norm(req.local_dir) !== '' && norm(live.localDir) === norm(req.local_dir);
  }
  return norm(live.endpoint) === norm(req.endpoint)
    && norm(live.bucket) === norm(req.bucket)
    && norm(live.region) === norm(req.region);
}
