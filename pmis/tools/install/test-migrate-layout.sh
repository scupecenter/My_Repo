#!/usr/bin/env bash
# Tests migrate-layout.sh on a fake root (no root, no systemd, no nginx): an installation with the old names is moved to the new names, the old paths
# stay as links, settings and units follow, the pgBackRest stanza is kept, a second run changes nothing, and a new installation is left alone.
# Run: tools/install/test-migrate-layout.sh
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
ok() { echo "ok   $1"; }; bad() { echo "FAIL $1" >&2; exit 1; }
R=$T/root
mkdir -p "$R/etc/gsdn-pmis" "$R/var/lib/gsdn-pmis/files" "$R/var/backups/gsdn-pmis/pgbackrest/backup/gsdn-pmis" "$R/usr/local/lib/gsdn-pmis" \
  "$R/opt/gsdn-pmis/api" "$R/var/www/gsdn-pmis" "$R/etc/ssl/gsdn-pmis" "$R/etc/systemd/system/gsdn-pmis-api.service.d" "$R/etc/nginx/sites-available" \
  "$R/etc/nginx/sites-enabled" "$R/etc/nginx/conf.d" "$R/etc/letsencrypt/renewal-hooks/deploy" "$R/etc/pgbackrest/conf.d"
echo doc > "$R/var/lib/gsdn-pmis/files/a.pdf"
printf 'DATABASE_URL=postgresql://pmis_app:x@127.0.0.1:5432/pmis\nSTORAGE_DIR=/var/lib/gsdn-pmis/files\nLOG_ANCHOR_DIR=/var/lib/gsdn-pmis/log-anchors\nPMIS_CONTEXT_KEY=abc\n' > "$R/etc/gsdn-pmis/pmis.env"
printf 'DB_NAME=pmis\nCONF_DIR=/etc/gsdn-pmis\n' > "$R/etc/gsdn-pmis/install.conf"
printf 'DB_BACKUP_STANZA=gsdn-pmis\nPMIS_DB_PORT=5432\nPMIS_DB_NAME=pmis\nRESTIC_REPOSITORY=/mnt/b/gsdn-files\nDB_LIVE_PGDATA=/var/lib/postgresql/16/main\n' > "$R/etc/gsdn-pmis/backup.env"
printf 'DB_BACKUP_STANZA=gsdn-pmis\nPMIS_DB_PORT=5432\nPMIS_DB_NAME=pmis\nDB_BACKUP_REPO1=/var/backups/gsdn-pmis/pgbackrest\n' > "$R/etc/pgbackrest/db-backup.env"
printf '[gsdn-pmis]\npg1-path=/var/lib/postgresql/16/main\n[global]\nrepo1-path=/var/backups/gsdn-pmis/pgbackrest\n' > "$R/etc/pgbackrest/pgbackrest.conf"
printf '[Service]\nUser=gsdn-pmis\nGroup=gsdn-pmis\nEnvironmentFile=/etc/gsdn-pmis/pmis.env\nExecStart=/usr/bin/node /opt/gsdn-pmis/api/dist/main.js\n' > "$R/etc/systemd/system/gsdn-pmis-api.service"
printf '[Service]\nEnvironment=X=1\nReadWritePaths=/var/lib/gsdn-pmis\n' > "$R/etc/systemd/system/gsdn-pmis-api.service.d/10.conf"
printf '[Service]\nUser=gsdn-minio\nExecStart=/usr/local/bin/minio server /var/lib/gsdn-pmis/minio\n' > "$R/etc/systemd/system/gsdn-pmis-minio.service"
printf '[Timer]\nOnCalendar=*:0/15\n' > "$R/etc/systemd/system/gsdn-pmis-db-check.timer"
printf '[Service]\nExecStart=/usr/local/lib/gsdn-pmis/db-backup-check.sh\n' > "$R/etc/systemd/system/gsdn-pmis-db-check.service"
printf 'server { ssl_certificate /etc/ssl/gsdn-pmis/cert.pem; root /var/www/gsdn-pmis; }\n' > "$R/etc/nginx/sites-available/gsdn-pmis"
ln -s /etc/nginx/sites-available/gsdn-pmis "$R/etc/nginx/sites-enabled/gsdn-pmis"
echo 'limit_req_zone x;' > "$R/etc/nginx/conf.d/gsdn-pmis-limits.conf"
printf '#!/bin/sh\nsystemctl reload nginx\n' > "$R/etc/letsencrypt/renewal-hooks/deploy/reload-nginx-gsdn-pmis"
printf 'gsdn-pmis\ngsdn-minio\n' > "$T/users"; printf 'gsdn-pmis\ngsdn-minio\n' > "$T/groups"
printf 'gsdn-pmis-api.service\ngsdn-pmis-db-check.timer\n' > "$T/active"
cat > "$T/systemctl" <<EOF
#!/usr/bin/env bash
echo "\$*" >> "$T/calls"
case "\$1" in
  is-active) shift; [[ \$1 == -q ]] && shift; grep -qx "\$1" "$T/active" ;;
  is-enabled) exit 0 ;;
  *) exit 0 ;;
esac
EOF
cat > "$T/idcmd" <<EOF
#!/usr/bin/env bash
file=users; [[ \$1 == -g ]] && file=groups
grep -qx "\$2" "$T/\$file"
EOF
cat > "$T/usermod" <<EOF
#!/usr/bin/env bash
echo "usermod \$*" >> "$T/calls"
if [[ \$1 == -l ]]; then sed -i "s/^\$3\$/\$2/" "$T/users"; fi
EOF
cat > "$T/groupmod" <<EOF
#!/usr/bin/env bash
echo "groupmod \$*" >> "$T/calls"
sed -i "s/^\$3\$/\$2/" "$T/groups"
EOF
printf '#!/bin/sh\n[ "$1" = "-t" ] && [ -e "%s/nginxfail" ] && exit 1\nexit 0\n' "$T" > "$T/nginx"
chmod +x "$T/systemctl" "$T/idcmd" "$T/usermod" "$T/groupmod" "$T/nginx"
run() { LAYOUT_ROOT="$R" SYSTEMCTL="$T/systemctl" IDCMD="$T/idcmd" USERMOD="$T/usermod" GROUPMOD="$T/groupmod" NGINX="$T/nginx" bash "$HERE/migrate-layout.sh"; }

run >"$T/out" 2>&1 || { cat "$T/out"; bad "migration failed"; }
[[ -d $R/etc/sham && ! -L $R/etc/sham && -L $R/etc/gsdn-pmis && $(readlink "$R/etc/gsdn-pmis") == /etc/sham ]] && ok "/etc/sham holds the files, the old path is a link to it" || bad "etc move"
for d in var/lib var/backups usr/local/lib opt var/www etc/ssl; do
  [[ -d $R/$d/sham && ! -L $R/$d/sham && -L $R/$d/gsdn-pmis ]] || bad "$d move"
done
ok "every folder was moved (not copied) and left a link"
[[ $(cat "$R/var/lib/sham/files/a.pdf") == doc ]] && ok "the stored files are intact" || bad "files lost"
[[ -f $R/etc/sham/sham.env && ! -e $R/etc/sham/pmis.env ]] && ok "pmis.env became sham.env" || bad "env rename"
grep -q '^STORAGE_DIR=/var/lib/sham/files$' "$R/etc/sham/sham.env" && grep -q '^LOG_ANCHOR_DIR=/var/lib/sham/log-anchors$' "$R/etc/sham/sham.env" && ok "paths inside sham.env follow" || bad "env paths"
grep -q '^PMIS_CONTEXT_KEY=abc$' "$R/etc/sham/sham.env" && grep -q 'pmis_app' "$R/etc/sham/sham.env" && ok "other settings, keys and the database role are untouched" || bad "env content"
grep -q '^DB_NAME=pmis$' "$R/etc/sham/install.conf" && ok "the database name of the installation is kept" || bad "db name"
grep -q '^SHAM_DB_PORT=5432$' "$R/etc/sham/backup.env" && grep -q '^SHAM_DB_NAME=pmis$' "$R/etc/sham/backup.env" && ! grep -q '^PMIS_DB' "$R/etc/sham/backup.env" && ok "PMIS_DB_* became SHAM_DB_* in backup.env" || bad "db env names"
grep -q '^DB_BACKUP_STANZA=gsdn-pmis$' "$R/etc/pgbackrest/db-backup.env" && grep -q '^SHAM_DB_NAME=pmis$' "$R/etc/pgbackrest/db-backup.env" && grep -q '^DB_BACKUP_REPO1=/var/backups/sham/pgbackrest$' "$R/etc/pgbackrest/db-backup.env" && grep -q '^\[gsdn-pmis\]' "$R/etc/pgbackrest/pgbackrest.conf" && ok "the pgBackRest stanza keeps its name" || bad "stanza"
grep -q '^repo1-path=/var/backups/sham/pgbackrest$' "$R/etc/pgbackrest/pgbackrest.conf" && ok "the pgBackRest repository path follows" || bad "repo path"
grep -q '^RESTIC_REPOSITORY=/mnt/b/gsdn-files$' "$R/etc/sham/backup.env" && ok "a path outside the moved folders is left alone" || bad "restic repo"
U=$R/etc/systemd/system
[[ -f $U/sham-api.service && -f $U/sham-minio.service && -f $U/sham-db-check.timer && -f $U/sham-db-check.service && ! -e $U/gsdn-pmis-api.service && ! -e $U/gsdn-pmis-minio.service && ! -e $U/gsdn-pmis-db-check.timer ]] && ok "units were written under the new names and the old ones removed" || bad "units"
grep -q '^User=sham$' "$U/sham-api.service" && grep -q 'EnvironmentFile=/etc/sham/sham.env' "$U/sham-api.service" && grep -q 'ExecStart=/usr/bin/node /opt/sham/api/dist/main.js' "$U/sham-api.service" && ok "the API unit points at the new user and paths" || bad "api unit"
grep -q '^User=sham-minio$' "$U/sham-minio.service" && grep -q '/var/lib/sham/minio' "$U/sham-minio.service" && ok "the MinIO unit points at the new user and path" || bad "minio unit"
grep -q 'ReadWritePaths=/var/lib/sham' "$U/sham-api.service.d/10.conf" && [[ ! -e $U/gsdn-pmis-api.service.d ]] && ok "the unit drop-in moved with its unit" || bad "drop-in"
grep -q '^daemon-reload$' "$T/calls" && grep -q '^enable -q sham-api.service$' "$T/calls" && grep -q '^disable gsdn-pmis-api.service$' "$T/calls" && ok "new units enabled, old units disabled, systemd reloaded" || bad "systemctl calls"
grep -q '^start sham-api.service$' "$T/calls" && grep -q '^start sham-db-check.timer$' "$T/calls" && ! grep -q '^start sham-minio' "$T/calls" && ok "only what was running is started again" || bad "restart set"
grep -q '^stop gsdn-pmis-api.service$' "$T/calls" && ok "the old services were stopped first" || bad "stop"
[[ $(sed -n 1p "$T/users") == sham && $(sed -n 2p "$T/users") == sham-minio ]] && grep -q '^usermod -l sham gsdn-pmis$' "$T/calls" && grep -q '^usermod -d /opt/sham sham$' "$T/calls" && ok "the service users and their home folder were renamed" || bad "users"
[[ -f $R/etc/nginx/sites-available/sham && -L $R/etc/nginx/sites-enabled/sham && ! -e $R/etc/nginx/sites-enabled/gsdn-pmis && -f $R/etc/nginx/conf.d/sham-limits.conf && ! -e $R/etc/nginx/sites-available/gsdn-pmis ]] && ok "the nginx site, its link and the limits file were renamed" || bad "nginx files"
grep -q 'ssl_certificate /etc/ssl/sham/cert.pem; root /var/www/sham;' "$R/etc/nginx/sites-available/sham" && grep -q '^reload nginx$' "$T/calls" && ok "the nginx site follows the new paths and nginx was reloaded" || bad "nginx content"
[[ -e $R/etc/letsencrypt/renewal-hooks/deploy/reload-nginx-sham && ! -e $R/etc/letsencrypt/renewal-hooks/deploy/reload-nginx-gsdn-pmis ]] && ok "the certbot renewal hook was renamed" || bad "hook"
before=$(find "$R" | sort | tr '\n' ' '); calls=$(wc -l < "$T/calls")
run >"$T/out2" 2>&1 || { cat "$T/out2"; bad "second run failed"; }
[[ $before == "$(find "$R" | sort | tr '\n' ' ')" && $calls == "$(wc -l < "$T/calls")" ]] && ok "a second run changes nothing" || bad "not idempotent"

# nginx refuses the moved site: the nginx files are put back, the stopped services are started anyway, and a later run finishes the move
R4=$T/nginxbad; mkdir -p "$R4/etc/gsdn-pmis" "$R4/etc/systemd/system" "$R4/etc/nginx/sites-available" "$R4/etc/nginx/sites-enabled"
printf '[Service]\nUser=gsdn-pmis\n' > "$R4/etc/systemd/system/gsdn-pmis-api.service"
printf 'server { root /var/www/gsdn-pmis; }\n' > "$R4/etc/nginx/sites-available/gsdn-pmis"; ln -s /etc/nginx/sites-available/gsdn-pmis "$R4/etc/nginx/sites-enabled/gsdn-pmis"
printf 'gsdn-pmis\n' > "$T/users"; printf 'gsdn-pmis\n' > "$T/groups"; printf 'gsdn-pmis-api.service\n' > "$T/active"; : > "$T/calls"; : > "$T/nginxfail"
run4() { LAYOUT_ROOT="$R4" SYSTEMCTL="$T/systemctl" IDCMD="$T/idcmd" USERMOD="$T/usermod" GROUPMOD="$T/groupmod" NGINX="$T/nginx" bash "$HERE/migrate-layout.sh"; }
if run4 >"$T/out4" 2>&1; then bad "a refused nginx test was accepted"; fi
grep -q 'nginx refused' "$T/out4" && [[ -f $R4/etc/nginx/sites-available/gsdn-pmis && -L $R4/etc/nginx/sites-enabled/gsdn-pmis && ! -e $R4/etc/nginx/sites-available/sham ]] && ok "a failing nginx test puts the old nginx files back and stops with a message" || bad "nginx rollback"
grep -q '^stop gsdn-pmis-api.service$' "$T/calls" && grep -q '^start sham-api.service$' "$T/calls" && [[ ! -e $R4/etc/sham-layout.restart ]] && ok "the services stopped for the move are started again (under the new names) on that failure" || bad "services not restarted after nginx failure"
rm -f "$T/nginxfail"; : > "$T/calls"
run4 >"$T/out5" 2>&1 || { cat "$T/out5"; bad "re-run after the nginx fix failed"; }
[[ -f $R4/etc/nginx/sites-available/sham && ! -e $R4/etc/nginx/sites-available/gsdn-pmis ]] && ok "a re-run after the fix finishes the nginx move" || bad "re-run nginx"
# a crash left the restart list: the next run starts those units before anything else
printf 'gsdn-pmis-api.service sham-api.service\n' > "$R4/etc/sham-layout.restart"; : > "$T/calls"
run4 >/dev/null 2>&1
grep -q '^start sham-api.service$' "$T/calls" && [[ ! -e $R4/etc/sham-layout.restart ]] && ok "a restart list left by an interrupted run is honoured and removed" || bad "restart list"

# a new installation (no old names): nothing happens
R2=$T/new; mkdir -p "$R2/etc/sham" "$R2/etc/systemd/system"; : > "$T/calls"; printf 'sham\n' > "$T/users"
LAYOUT_ROOT="$R2" SYSTEMCTL="$T/systemctl" IDCMD="$T/idcmd" USERMOD="$T/usermod" GROUPMOD="$T/groupmod" NGINX="$T/nginx" bash "$HERE/migrate-layout.sh" >/dev/null 2>&1
[[ ! -s $T/calls && ! -e $R2/etc/gsdn-pmis ]] && ok "a new installation is left alone" || bad "new install touched"

# both old and new real folders: refused before any change
R3=$T/both; mkdir -p "$R3/etc/gsdn-pmis" "$R3/etc/sham" "$R3/etc/systemd/system"; : > "$T/calls"
if LAYOUT_ROOT="$R3" SYSTEMCTL="$T/systemctl" IDCMD="$T/idcmd" USERMOD="$T/usermod" GROUPMOD="$T/groupmod" NGINX="$T/nginx" bash "$HERE/migrate-layout.sh" >/dev/null 2>&1; then bad "both folders accepted"; else
  [[ ! -s $T/calls && -d $R3/etc/gsdn-pmis && ! -L $R3/etc/gsdn-pmis ]] && ok "two real folders (old and new) are refused before any change" || bad "refusal changed files"; fi
echo "migrate-layout: all checks passed"
