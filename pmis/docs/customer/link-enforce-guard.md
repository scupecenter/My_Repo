# Check existing data before enforcing a link

Settings > Register links has a Check button per link. It shows how many saved records point at nothing, and for a same-site link how many point at another site. Switching a link to Enforce, or turning same-site on under Enforce, is refused with these counts while any bad row exists. Nothing is changed by the check.

A System Admin also sees "Check all links" at the top of the table. It runs the same check for every link in one pass and fills the Existing data column, so you can see which links are clean before switching any of them to Enforce. It only reads; it changes nothing.
