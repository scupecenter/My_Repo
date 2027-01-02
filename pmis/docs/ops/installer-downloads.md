# Installer downloads (L-5)

- Node.js: the installer adds the signed package repository for the Node.js major that CI tests, and installs from it. The repository signing key is fetched, its fingerprint must equal the one pinned in `install-ubuntu.sh` (`NODE_KEY_FPR` check), and apt verifies every package against that key (`Signed-By`). No script is piped into a shell. Check: `tools/install/test-installer-downloads.sh`.
- MinIO (optional storage): the installer does not download it by itself. Place `minio` and `mc` at `/usr/local/bin` (chmod 755), or set `MINIO_URL` and `MINIO_SHA256` (and `MC_URL`, `MC_SHA256`) in the environment; the file is kept only when `sha256sum -c` passes. Otherwise choose local disk storage.
- The secret scan program in the CI workflow is downloaded without a checksum. That file is under `.github`, which this change does not touch: left open.
