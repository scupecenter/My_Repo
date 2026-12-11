#!/usr/bin/env bash
# License gate for the packages that ship at run time (production dependencies of the API and the web app).
# Needs `npm ci --ignore-scripts --omit=dev` to have run in apps/api and apps/web. Fails on any license that is not on the allowlist.
# The packages of this repository carry no license field on purpose (see LICENSE) and are excluded by name.
# Reviewed exceptions: buffers@0.1.1 declares no license in its package (it is pulled in by exceljs); see THIRD_PARTY_NOTICES.md.
# @img/sharp-libvips-* (LGPL-3.0-or-later, the image engine under `sharp`, owner decision D63): the exact platform builds of the version pulled by the pinned sharp (1.3.4 for sharp 0.35.5, 1.3.5 for sharp 0.35.6), used unmodified as a dynamically linked library.
# duck@0.1.12 declares the license "BSD" without a clause count; its LICENSE file is the 2-clause BSD text (pulled in by mammoth > lop, API only).
# web-push@4.0.0 is MPL-2.0 (file-level copyleft); reviewed exception, used unmodified as a dependency, API only (web push, D65).
# BlueOak-1.0.0: permissive model license (Blue Oak Council, rated same class as MIT/ISC); the glob/minimatch family moved to it (minimatch 11, @isaacs/nonrecursive-glob-match). Owner approved 2026-12-08.
# elkjs@0.11.1 is EPL-2.0 (weak copyleft); reviewed exception: graph-layout engine of Prisma Studio's dev UI (@prisma/studio-core), used unmodified, and present in the production scan only because npm installs devOptional packages under --omit=dev.
# BlueOak-1.0.0 (permissive, OSI-approved, MIT-like) is allowed: glob 14 (pinned by L-11) and its dependencies minimatch and @isaacs/nonrecursive-glob-match carry it, so no glob pin of the current line can avoid it.
# PSF-2.0: permissive OSI-approved license (Python Software Foundation, same class as MIT/BSD); pulled in by mammoth 1.13.1 > argparse 3.x (argparse 1.x on main was MIT).
set -euo pipefail
cd "$(dirname "$0")/../.."
allow='MIT;MIT*;ISC;Apache-2.0;BSD-2-Clause;BSD-3-Clause;0BSD;Unlicense;(MIT AND Zlib);(MIT OR GPL-3.0-or-later);OFL-1.1;BlueOak-1.0.0;PSF-2.0'
skip='@sham/sham-api@0.1.0;@sham/sham-web@0.1.0;buffers@0.1.1;duck@0.1.12;@img/sharp-libvips-linux-x64@1.3.4;@img/sharp-libvips-linux-arm64@1.3.4;@img/sharp-libvips-linuxmusl-x64@1.3.4;@img/sharp-libvips-linuxmusl-arm64@1.3.4;@img/sharp-libvips-linux-x64@1.3.5;@img/sharp-libvips-linux-arm64@1.3.5;@img/sharp-libvips-linuxmusl-x64@1.3.5;@img/sharp-libvips-linuxmusl-arm64@1.3.5;web-push@4.0.0;elkjs@0.11.1'
for app in api web; do
  echo "== apps/$app"
  (cd "apps/$app" && npx --yes license-checker-rseidelsohn@4.3.0 --production --onlyAllow "$allow" --excludePackages "$skip" --summary)
done
