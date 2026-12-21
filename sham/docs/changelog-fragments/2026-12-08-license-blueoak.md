## 2026-12-08: Allowing the BlueOak-1.0.0 licence in the licence gate
**Security / supply chain**
- Installing glob at 14.0.6 (L-11) brings packages under the BlueOak-1.0.0 licence (glob, minimatch and nonrecursive-glob-match). The licence is permissive, OSI-approved and similar to MIT, so it was added to the allowlist in tools/checks/check-licenses.sh with an explanation, and no change to the rest of the list.
