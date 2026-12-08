# Installer downloads (L-5)

- Node.js 22: the installer downloads one pinned release from nodejs.org (`NODE_VERSION` in `install-ubuntu.sh`) and checks its sha256 before unpacking. No script is piped into a shell. To move to a newer 22.x, change the version and both sums together (sums are in `SHASUMS256.txt` of that release). Check: `tools/install/test-installer-downloads.sh`.
- MinIO (optional storage): the installer does not download it by itself. Place `minio` and `mc` at `/usr/local/bin` (chmod 755), or set `MINIO_URL` and `MINIO_SHA256` (and `MC_URL`, `MC_SHA256`) in the environment; the file is kept only when `sha256sum -c` passes. Otherwise choose local disk storage.
- The secret scan program in the CI workflow is downloaded without a checksum. That file is under `.github`, which this change does not touch: left open.
