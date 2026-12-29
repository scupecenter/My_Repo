/**
 * Compatibility re-export: the one secret vault moved to common/ in #4414.
 * Carriers that still import integrations/framework/secret-vault keep
 * working whichever order they merge in; new code imports
 * common/secret-vault directly. vaultForConfig stays here because it reads
 * the config key family (config/enc-keys), which common/ never imports.
 */
import { integrationEncKeys } from "../../config/enc-keys";
import { makeVault, type MasterKeys, type Vault } from "../../common/secret-vault";

export * from "../../common/secret-vault";

/**
 * The one vault construction for the whole system: the FILE_ENC master ring
 * seals every new secret, and the integration key family (dedicated
 * INTEGRATION_ENC_KEY first, then the derived and pre-fix read-only keys)
 * reads legacy v1 envelopes. No call site builds its own vault or passes the
 * raw TOTP key as the legacy key.
 */
export function vaultForConfig(config: {
  fileEnc: MasterKeys;
  totpEncKey: string;
  integrationEncKey?: string;
}): Vault {
  const legacy = integrationEncKeys(config.totpEncKey, config.integrationEncKey);
  if (!legacy) throw new Error('vault: malformed encryption key configuration');
  return makeVault(config.fileEnc, legacy);
}
