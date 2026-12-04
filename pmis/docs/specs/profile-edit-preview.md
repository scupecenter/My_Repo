# Preview before a profile change that reaches many (N-049)

Status (checked against main 2026-12-04): not determined. It names too few identifiers or paths to check in code (only 1 or 2, found); read the code for the current behavior.

When a permission profile is used by assignments, the editor shows what the change does before the save: how many assignments it applies to, the grants added and the grants removed, in plain words. The save button stays off until the person ticks "I looked at the change". A profile with no assignment saves as before.

- Display and confirm only. The saved body, the If-Match rule, the reason rule and the permission checks are unchanged. No grant is widened.
- One switch per browser, on by default: Settings > Screens > Records, "Ask to look at a profile change before saving it". Turn it off to skip the tick.
- Reads `assignment_count` from the existing profile list.

No new endpoint, no migration. English and Arabic.
