import type { Actor } from './wf-helpers';

/**
 * Test files run in parallel on one shared database and several of them write /settings/ui-features, so a version read at the top of a test can be stale
 * by the time of the write (412 before the body is even checked). Read the version right before each write and retry when another file got in between.
 * A test that checks a stale version on purpose (412) keeps its own explicit If-Match and does not use this.
 */
export async function putUiFeatures(who: Actor, body: unknown): Promise<Awaited<ReturnType<Actor['api']['call']>>> {
  let res = await who.api.call('put', '/settings/ui-features', body, { 'If-Match': String((await who.api.call('get', '/settings/ui-features')).headers.etag) });
  for (let i = 0; i < 5 && res.status === 412; i += 1) {
    res = await who.api.call('put', '/settings/ui-features', body, { 'If-Match': String((await who.api.call('get', '/settings/ui-features')).headers.etag) });
  }
  return res;
}
