# Generic region names (RN-1)

The seven seeded regions now show as "Region 1" to "Region 7" (English) and the Arabic forms of "Region 1" to "Region 7". Region ids and codes are unchanged, so rights, assignments, imports by code and the staff registry are not affected.

What the migration (0948) does:
- Renames a region only while it still holds the name the first migration seeded. A name an administrator already changed in Settings > Regions is kept. A second run changes nothing.
- Adds the new names as region aliases, so an import or a site creation that writes "Region 7" or the Arabic form of "Region 7" resolves. The aliases that already exist (the old names, the codes, the "Area" values) are kept.

Region aliases: Settings > Template mapping > Region aliases (reason required, audited). Imports and site creation resolve a region only through this table, so any other name a file uses is added there.

The Profile page now shows the region names from the server, not a built-in list.

Follow-ups: the staff registry region values now follow the regions table (migration 7502, STAFF-CHECK-GENERICISATION): the stored codes are unchanged and the check is `staff_region_ok` (the regions table, case-insensitive, or All), with the generic names returned as region_name_en/region_name_ar. Still not changed: the fleet home-region list values (stored values with their own checks).
