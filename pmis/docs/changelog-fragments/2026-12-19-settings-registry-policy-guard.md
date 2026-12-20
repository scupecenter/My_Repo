# Settings registry declaration completed (9944)

- Every setting in the central registry now always declares its owner door, its Settings screen,
  what disabling it does (`disable_effect`) and the version of that declared policy
  (`policy_version`, starting at 1).
- Existing declarations were completed in place (owner door `admin_save_setting`, the one write
  door, and the registry screen where no narrower door/screen was declared); stored setting
  values were not touched.
- Registering a key now requires its owner door and screen, and an attribution can no longer be
  cleared back to unverified. Changing the declared policy increments `policy_version` for the
  next writes only; earlier audit records keep their recorded snapshot.
