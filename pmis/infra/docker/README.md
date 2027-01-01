# PMO/PMIS with Docker Compose

A second way to run the same system on any server that has Docker with the Compose plugin. The Ubuntu installer
(`tools/install/install-ubuntu.sh`) stays the main path and is the one with backups, virus scan and certificates from Let's Encrypt.

Four containers: `clamav` (virus scan for uploads, on by default, `MALWARE_SCAN=clamd` with `SCAN_FAILURE=fail_closed`, the same posture as the Ubuntu installer), `db` (PostgreSQL 16 with pgvector, `pgvector/pgvector:pg16`, which migration 9735 requires), `api` (built from `apps/api`), `web` (the web app behind nginx, from the same template and security headers as the installer).
A fourth one-shot container, `migrate`, runs before the API on every start. It uses the same library as the installer
(`tools/install/lib-migrate.sh`): creates the application role, applies the migrations, refreshes the rights, loads the session key, records the
deployment and creates the first System Admin when none exists.

## First start

    bash infra/docker/setup.sh                        # writes infra/docker/.env with new random keys; never overwrites it
    ADMIN_NAME="Full Name" ADMIN_EMAIL=name@example.org ADMIN_PASSWORD='...' \
      docker compose -f infra/docker/docker-compose.yml up -d --build

`setup.sh` takes `SERVER_NAME` (default `localhost`), `HTTPS_PORT` (443) and `HTTP_PORT` (80) from the environment.
It also takes `COLLECTOR_BIND_ADDR` (default `127.0.0.1`): the host address the SNMP/syslog collector ports
(514/tcp+udp, 162/udp) bind to. Loopback means an idle collector is unreachable from the network; to receive
traps/syslog from devices, set it to the address of the management interface the devices send to (one specific
address, firewalled to the trusted device sources) and recreate the `collector` service. `0.0.0.0` publishes
on every interface and is never the default. The admin values are read from the
shell for the first start only and are never written to a file. Later starts need no admin values.

Open `https://<SERVER_NAME>:<HTTPS_PORT>/` and sign in with the admin email and password.

## Certificate

The web container makes a self-signed certificate on its first start. To use your own, put `fullchain.pem` and `privkey.pem` in the `certs` volume
(`docker run --rm -v sham_certs:/c -v "$PWD":/in alpine cp /in/fullchain.pem /in/privkey.pem /c/`) and restart `web`. Or put your own reverse proxy in front.

## Data and updates

Everything that must be kept is in `infra/docker/.env` (keys) and four volumes: `pgdata` (database), `storage` (documents), `anchors` (log integrity
anchors), `certs`. Never change a key in `.env` once the system is in use. Update: `git pull`, then `docker compose -f infra/docker/docker-compose.yml up -d --build`;
new migrations are applied by the `migrate` step first.

Back up the database with `docker compose -f infra/docker/docker-compose.yml exec db pg_dump -U postgres -Fc sham > sham.dump` and copy the `storage` volume and `.env`.

## What this option does not include

Compared with the Ubuntu installer: no scheduled backups and restore tests (pgBackRest, restic), no MinIO (documents go to the
`storage` volume), no Let's Encrypt, no firewall setup, no system timers. Add them on the host, or use the installer.

## Test

`bash infra/docker/test-docker.sh` (CI job `docker-install`): setup, build, start, web 200, API 401 without a session, security headers, http redirect, first admin signs in, then a
second start that must apply nothing new.
