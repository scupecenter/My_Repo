#!/usr/bin/env bash
# Workspace: bring an installation to the current layout, in place. Data and settings are kept, nothing is rebuilt.
#   Layout: user sham, /etc/sham, /var/lib/sham, /var/backups/sham, /usr/local/lib/sham, /opt/sham, /var/www/sham,
#        /etc/ssl/sham, sham.env, units sham-api, sham-minio, sham-db-*, sham-files-backup, nginx site sham
# Called by update.sh and install-ubuntu.sh before they read any answer. Running it again changes nothing. A symbolic link stays at each relocated
# directory path for one release, so a script or a command line that still uses that path keeps working.
# The pgBackRest stanza name is NOT changed (changing a stanza needs a new stanza and a new full backup): an existing server keeps the stanza it has
# (DB_BACKUP_STANZA in backup.env) and only new installations use the stanza sham. The database name is kept too (install.conf).
# Test hooks (no root, no systemd): LAYOUT_ROOT is a prefix for every path, SYSTEMCTL, USERMOD, GROUPMOD, NGINX and ID name the commands.
#   sudo bash pmis/tools/install/migrate-layout.sh
set -euo pipefail

R=${LAYOUT_ROOT:-}
SYSTEMCTL=${SYSTEMCTL:-systemctl}; USERMOD=${USERMOD:-usermod}; GROUPMOD=${GROUPMOD:-groupmod}; NGINX=${NGINX:-nginx}; IDCMD=${IDCMD:-id}
log() { echo "==> layout: $*"; }
die() { echo "migrate-layout: $*" >&2; exit 1; }
[[ -n $R || $EUID -eq 0 ]] || die "Run as root: sudo bash $0"

OLD_DIRS=(/etc/gsdn-pmis /var/lib/gsdn-pmis /var/backups/gsdn-pmis /usr/local/lib/gsdn-pmis /opt/gsdn-pmis /var/www/gsdn-pmis /etc/ssl/gsdn-pmis)
NEW_DIRS=(/etc/sham /var/lib/sham /var/backups/sham /usr/local/lib/sham /opt/sham /var/www/sham /etc/ssl/sham)
UNIT_DIR=$R/etc/systemd/system

# Units that were running are started again however this script ends (a failed nginx test, a refusal, a crash on the next run). The list is kept in
# a file outside the moved folders: "<stopped unit> <replacement unit>" per line. A run that finds the file starts those units first.
STATE=$R/etc/sham-layout.restart
start_listed() {
  [[ -f $STATE ]] || return 0
  local o n
  while read -r o n; do
    [[ -n $n ]] || continue
    if [[ -e $UNIT_DIR/$n ]]; then "$SYSTEMCTL" start "$n" 2>/dev/null || echo "WARNING: could not start $n; check: journalctl -u $n" >&2
    elif [[ -e $UNIT_DIR/$o ]]; then "$SYSTEMCTL" start "$o" 2>/dev/null || echo "WARNING: could not start $o; check: journalctl -u $o" >&2; fi
  done < "$STATE"
  rm -f "$STATE"
}
start_listed

is_legacy_dir() { [[ -d $R$1 && ! -L $R$1 ]]; }
legacy=0
for i in "${!OLD_DIRS[@]}"; do
  if is_legacy_dir "${OLD_DIRS[$i]}"; then
    legacy=1
    if [[ -e $R${NEW_DIRS[$i]} && ! -L $R${NEW_DIRS[$i]} ]]; then
      die "Both ${OLD_DIRS[$i]} and ${NEW_DIRS[$i]} exist as real folders. Nothing was changed. Merge them by hand, then run it again."
    fi
  fi
done
ls "$UNIT_DIR"/gsdn-pmis-*.service "$UNIT_DIR"/gsdn-minio.service >/dev/null 2>&1 && legacy=1
[[ -e $R/etc/nginx/sites-available/gsdn-pmis ]] && legacy=1
if (( ! legacy )); then
  # Nothing remains to update (a new installation, or an installation already at the current layout). Hook and user names are still tidied below only when they exist.
  [[ -e $R/etc/letsencrypt/renewal-hooks/deploy/reload-nginx-gsdn-pmis || $($IDCMD -u gsdn-pmis 2>/dev/null || true) != "" ]] || exit 0
fi
log "bringing the installation to the current layout (sham)"

# 1. stop the services (they are started again at the end)
unit_new_name() { local n=$1; n=${n/#gsdn-pmis-minio/sham-minio}; n=${n/#gsdn-minio/sham-minio}; n=${n/#gsdn-pmis-/sham-}; echo "$n"; }
shopt -s nullglob
OLD_UNITS=("$UNIT_DIR"/gsdn-pmis-*.service "$UNIT_DIR"/gsdn-pmis-*.timer)
[[ ! -e $UNIT_DIR/gsdn-minio.service ]] || OLD_UNITS+=("$UNIT_DIR/gsdn-minio.service")
for f in "${OLD_UNITS[@]}"; do
  u=$(basename "$f")
  if "$SYSTEMCTL" is-active -q "$u" 2>/dev/null; then echo "$u $(unit_new_name "$u")" >> "$STATE"; fi
done
trap start_listed EXIT
for f in "${OLD_UNITS[@]}"; do "$SYSTEMCTL" stop "$(basename "$f")" 2>/dev/null || true; done

# 2. the service users (login, group and home folder updated)
rename_user() {  # source target home
  local old=$1 new=$2 home=$3
  if "$IDCMD" -u "$old" >/dev/null 2>&1 && ! "$IDCMD" -u "$new" >/dev/null 2>&1; then
    "$USERMOD" -l "$new" "$old"
    if "$IDCMD" -g "$old" >/dev/null 2>&1 && ! "$IDCMD" -g "$new" >/dev/null 2>&1; then "$GROUPMOD" -n "$new" "$old"; fi
    [[ -z $home ]] || "$USERMOD" -d "$home" "$new"
    log "service user is $new"
  fi
}

# 3. the folders: moved, not copied; a link is left for one release
for i in "${!OLD_DIRS[@]}"; do
  o=$R${OLD_DIRS[$i]}; n=$R${NEW_DIRS[$i]}
  if is_legacy_dir "${OLD_DIRS[$i]}"; then
    mkdir -p "$(dirname "$n")"
    if [[ -L $n ]]; then rm -f "$n"; fi
    mv -- "$o" "$n"
    ln -s "${NEW_DIRS[$i]}" "$o"
    log "${OLD_DIRS[$i]} -> ${NEW_DIRS[$i]} (link kept)"
  fi
done
rename_user gsdn-pmis sham /opt/sham
rename_user gsdn-minio sham-minio ""

# 4. the settings files: settings file is sham.env; paths and variable names inside them are updated
CONF=$R/etc/sham
if [[ -f $CONF/pmis.env && ! -e $CONF/sham.env ]]; then mv -- "$CONF/pmis.env" "$CONF/sham.env"; log "pmis.env -> sham.env"; fi
if [[ -f $CONF/pmis.env && -f $CONF/sham.env ]]; then die "Both $CONF/pmis.env and $CONF/sham.env exist. Nothing more was changed; decide which one is current."; fi
[[ ! -e $R/etc/gsdn-pmis/pmis.env ]] || true
rewrite() {  # file: keeps mode and owner (sed -i writes a new file, so it is done in place with a copy back)
  local f=$1 t
  [[ -f $f && ! -L $f ]] || return 0
  t=$(mktemp)
  sed -E -e 's#/(etc|var/lib|var/backups|usr/local/lib|opt|var/www|etc/ssl)/gsdn-pmis#/\1/sham#g' \
         -e 's#/etc/sham/pmis\.env#/etc/sham/sham.env#g' \
         -e 's/^PMIS_DB_PORT=/SHAM_DB_PORT=/; s/^PMIS_DB_NAME=/SHAM_DB_NAME=/' \
         -e 's/gsdn-pmis-minio/sham-minio/g; s/gsdn-minio/sham-minio/g' \
         -e 's/^(User|Group)=gsdn-pmis$/\1=sham/' "$f" > "$t"
  if ! cmp -s "$f" "$t"; then cat "$t" > "$f"; fi
  rm -f "$t"
}
for f in "$CONF"/sham.env "$CONF"/install.conf "$CONF"/backup.env "$CONF"/minio.env; do rewrite "$f"; done
for f in "$R"/etc/pgbackrest/pgbackrest.conf "$R"/etc/pgbackrest/db-backup.env "$R"/etc/pgbackrest/conf.d/*.conf; do rewrite "$f"; done
DBENV=$R/etc/pgbackrest/db-backup.env
if [[ -f $DBENV ]] && ! grep -q '^DB_BACKUP_STANZA=' "$DBENV" && [[ -d $R/var/backups/sham/pgbackrest/backup/gsdn-pmis ]]; then
  echo 'DB_BACKUP_STANZA=gsdn-pmis' >> "$DBENV"   # keep the stanza the repository already has
fi
[[ ! -d $R/var/backups/sham/pgbackrest/backup/gsdn-pmis ]] || log "pgBackRest stanza stays gsdn-pmis (changing it needs a new full backup; a later release can do it)"

# 5. the systemd units: written again, the others disabled and removed
for f in "${OLD_UNITS[@]}"; do
  u=$(basename "$f"); nu=$(unit_new_name "$u")
  was_enabled=0; "$SYSTEMCTL" is-enabled -q "$u" 2>/dev/null && was_enabled=1
  "$SYSTEMCTL" disable "$u" 2>/dev/null || true
  rewrite_unit=$(mktemp)
  sed -E -e 's#/(etc|var/lib|var/backups|usr/local/lib|opt|var/www|etc/ssl)/gsdn-pmis#/\1/sham#g' -e 's#/etc/sham/pmis\.env#/etc/sham/sham.env#g' \
         -e 's/gsdn-pmis-minio/sham-minio/g; s/gsdn-minio/sham-minio/g; s/gsdn-pmis-/sham-/g' \
         -e 's/^(User|Group)=gsdn-pmis$/\1=sham/' "$f" > "$rewrite_unit"
  cat "$rewrite_unit" > "$UNIT_DIR/$nu"; rm -f "$rewrite_unit" "$f"
  if [[ -d $f.d ]]; then
    mkdir -p "$UNIT_DIR/$nu.d"
    for d in "$f.d"/*.conf; do
      sed -E -e 's#/(etc|var/lib|var/backups|usr/local/lib|opt|var/www|etc/ssl)/gsdn-pmis#/\1/sham#g' -e 's#/etc/sham/pmis\.env#/etc/sham/sham.env#g' \
             -e 's/gsdn-pmis-minio/sham-minio/g; s/gsdn-minio/sham-minio/g; s/gsdn-pmis-/sham-/g' "$d" > "$UNIT_DIR/$nu.d/$(basename "$d")"
    done
    rm -rf "$f.d"
  fi
  (( was_enabled )) && "$SYSTEMCTL" enable -q "$nu" 2>/dev/null || true
  log "unit $u -> $nu"
done
(( ${#OLD_UNITS[@]} == 0 )) || "$SYSTEMCTL" daemon-reload

# 6. nginx: the site, its enabled link and the limits file; the files are put back when nginx refuses the result
NGX=$R/etc/nginx
if [[ -f $NGX/sites-available/gsdn-pmis ]]; then
  [[ ! -e $NGX/sites-available/sham ]] || die "Both nginx sites gsdn-pmis and sham exist. Nothing more was changed."
  mv -- "$NGX/sites-available/gsdn-pmis" "$NGX/sites-available/sham"
  rewrite "$NGX/sites-available/sham"
  [[ ! -L $NGX/sites-enabled/gsdn-pmis ]] || { rm -f "$NGX/sites-enabled/gsdn-pmis"; ln -s /etc/nginx/sites-available/sham "$NGX/sites-enabled/sham"; }
  if [[ -f $NGX/conf.d/gsdn-pmis-limits.conf ]]; then mv -- "$NGX/conf.d/gsdn-pmis-limits.conf" "$NGX/conf.d/sham-limits.conf"; rewrite "$NGX/conf.d/sham-limits.conf"; fi
  if command -v "$NGINX" >/dev/null 2>&1; then
    if "$NGINX" -t >/dev/null 2>&1; then "$SYSTEMCTL" reload nginx || true; log "nginx site moved to sham and reloaded"
    else
      mv -- "$NGX/sites-available/sham" "$NGX/sites-available/gsdn-pmis"
      [[ ! -L $NGX/sites-enabled/sham ]] || { rm -f "$NGX/sites-enabled/sham"; ln -s /etc/nginx/sites-available/gsdn-pmis "$NGX/sites-enabled/gsdn-pmis"; }
      [[ ! -f $NGX/conf.d/sham-limits.conf ]] || mv -- "$NGX/conf.d/sham-limits.conf" "$NGX/conf.d/gsdn-pmis-limits.conf"
      die "nginx refused the moved site; the nginx files were put back. The folders and services were already moved: run nginx -t and fix, then run it again."
    fi
  else log "nginx site moved to sham"; fi
fi
H=$R/etc/letsencrypt/renewal-hooks/deploy
if [[ -e $H/reload-nginx-gsdn-pmis || -L $H/reload-nginx-gsdn-pmis ]]; then
  if [[ -e $H/reload-nginx-sham ]]; then rm -f "$H/reload-nginx-gsdn-pmis"; else mv -- "$H/reload-nginx-gsdn-pmis" "$H/reload-nginx-sham"; fi
  log "certbot renewal hook updated"
fi

# 7. start again what ran before
start_listed
log "done. Links are in place for this release only; use the current paths (/etc/sham, sham-api, user sham)."
