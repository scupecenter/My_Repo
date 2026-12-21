## Row security for external-integration and version tables (V2-3)

### Security
- External-integration tables (SCIM, e-signature and sync) and version management: row security enabled with no policy for the application role.
- Enabling row security (RLS) on the named tables and repeating the revocation of all privileges from the application role `pmis_app`; access remains exclusively through SECURITY DEFINER functions as before.
