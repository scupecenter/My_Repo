# Trust seal vault

Trust secrets are sealed by a screen-passphrase vault instead of an environment key, with automatic migration of existing secrets; FILE_ENC_KEY is no longer required to boot, and PKCS#11 uses a shipped library profile or an https network HSM instead of a typed server path.
