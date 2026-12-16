import type { Tx } from '../db/db.service';
import type { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';

/**
 * The SSO doors (oidc_state_create, oidc_state_load/consume/finish, oidc_user_upsert, saml_link_user) open only inside a signed job context that names the callback
 * (migration 9336). A public callback has no signed-in person, so it starts its own short transaction with a user-less job context.
 */
/** saml_login: the public sign-in reads (provider list, SP metadata, the login redirect); local_sign_in: the SAML-enforcement check of a local sign-in (4264). */
export type SsoCallbackJob = 'oidc_start' | 'oidc_callback' | 'saml_callback' | 'saml_login' | 'local_sign_in' | 'sso_login';

export function inSsoDoor<T>(db: DbService, job: SsoCallbackJob, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.client.$transaction(async (tx) => {
    await applyContext(tx, jobContext(job));
    return fn(tx);
  });
}
