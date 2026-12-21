## 2026-12-04 (C04NeutralCodeGuard): The neutrality check extends to code and database mirrors

**Added.** A new CI check (C-04) prevents any new code file, SQL mirror, design file or installer tool that mentions the country name, the previous platform or a competing tool, with a baseline list tolerating the existing files (135 files) until their renaming within C-04 completes. Produced neutral names (regions, register key, time zone) are outside the scope.
