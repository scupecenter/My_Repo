#!/usr/bin/env bash
# Sham PMIS: the Content-Security-Policy header line of the nginx site, one place for the installer and the Docker web image.
#   . lib-csp.sh; csp_directive report-only|enforce|off     prints the nginx "add_header" line (nothing for off)
CSP_POLICY="default-src 'self'; script-src 'self'; style-src 'self'; style-src-elem 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; report-uri /api/v1/csp-report"
csp_directive() {
  case $1 in
    report-only) printf 'add_header Content-Security-Policy-Report-Only "%s" always;' "$CSP_POLICY" ;;
    enforce)     printf 'add_header Content-Security-Policy "%s" always;' "$CSP_POLICY" ;;
    off)         printf '' ;;
    *) echo "csp_directive: mode must be report-only, enforce or off (got: $1)" >&2; return 1 ;;
  esac
}
