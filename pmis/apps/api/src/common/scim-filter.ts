import SCIMMY from 'scimmy';
import { problems } from './problem';

/**
 * SCIM 2.0 filter parsing (architecture item 23): the one SCIM stack,
 * parsed by the SCIMMY library here, never by a regex. Resource doors live
 * in external-integrations (the one `scim` kind, DB doors, bearer token
 * from Settings) and the SSO stack in sso/; this parser sits in common
 * (platform layer) so neither door imports the sso module and the module
 * import cycle does not grow. Entra provisioning probes with
 * `userName eq "<upn>"` before every push.
 */

/**
 * The userName a SCIM list filter asks for. No filter lists everyone; a
 * filter that does not parse, or that asks for anything the list door
 * cannot answer exactly, is refused 400 rather than silently listing
 * every provisioned user.
 */
export function scimFilterUserName(filter: string | undefined): string | null {
  const text = (filter ?? '').trim();
  if (!text) return null;
  let parsed: unknown;
  try {
    parsed = new SCIMMY.Types.Filter(text);
  } catch {
    throw problems.badRequest('The SCIM filter does not parse. Use userName eq "<user name>".');
  }
  // The library parses to an array of attribute maps: [{userName:["eq","a@b"]}].
  const clauses = Array.isArray(parsed) ? parsed : [];
  let userName: string | null = null;
  for (const clause of clauses) {
    if (!clause || typeof clause !== 'object') {
      throw problems.badRequest('The SCIM filter is not supported. Use userName eq "<user name>".');
    }
    for (const [attr, value] of Object.entries(clause as Record<string, unknown>)) {
      const pair = Array.isArray(value) ? value : [];
      if (attr.toLowerCase() === 'username' && pair[0] === 'eq' && typeof pair[1] === 'string') {
        userName = pair[1];
      } else {
        throw problems.badRequest('The SCIM filter is not supported. Use userName eq "<user name>".');
      }
    }
  }
  if (userName === null) {
    throw problems.badRequest('The SCIM filter is not supported. Use userName eq "<user name>".');
  }
  return userName;
}
