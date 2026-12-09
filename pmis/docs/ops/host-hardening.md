# Host hardening (S-4 of the security review)

What the installer does on the server beyond the application, and how to turn a part off.

## Firewall (ufw)

An unattended run (`AUTO`) turns ufw on by default, allowing only the SSH port (`SSH_PORT`, default 22), HTTP and HTTPS. `UFW=off` in the environment skips it. An interactive run still asks, because ufw blocks every other port and a wrong answer on a shared server breaks the other apps.

## Automatic security updates

`unattended-upgrades` is installed and switched on (`/etc/apt/apt.conf.d/20auto-upgrades`); Ubuntu's default configuration applies the security pocket. `HARDENING=off` skips this and fail2ban (an appliance image that manages its own updates).

## fail2ban

The `sshd` jail is enabled on the SSH port: an address that fails sign-in 5 times in 10 minutes is banned for an hour (`/etc/fail2ban/jail.d/gsdn-sshd.local`). Check with `fail2ban-client status sshd`.

## nginx and TLS

- `server_tokens off`: error pages and the Server header no longer name the nginx version.
- TLS 1.2/1.3 with the modern cipher list only, session tickets off, a 10 MB shared session cache.
- OCSP stapling for Let's Encrypt certificates (`TLS_MODE` 1 or 4): the server hands the client the CA's revocation proof. A private or self-signed certificate has no public responder, so stapling stays off there.
- Request size is per route: 1 MB on the sign-in routes, 25 MB where uploads go (S-3).
- The personal calendar feed link carries its secret in the URL path, so nginx writes no access log line for `/api/v1/me/calendar-feed/` (L-2). The application log already masks that segment.

## SSH

Password sign-in over SSH is the most common way into a server like this. By default the installer does not change sshd (a wrong edit locks everyone out) and prints the recommendation instead.

`SSHD_ENFORCE_KEYS=on` turns password sign-in off, guarded against lockout: the installer first checks that at least one account has a working key (`~/.ssh/authorized_keys`, otherwise it refuses and leaves sshd alone), backs up `sshd_config`, writes the change as a drop-in (`/etc/ssh/sshd_config.d/gsdn-keys-only.conf`: `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin prohibit-password`), tests it with `sshd -t` before applying, and removes the drop-in again if the test fails. Rollback: delete the drop-in and reload ssh.
