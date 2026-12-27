## 2026-12-04: Report and export screens: loading and error states
**Fixed**
- The "unattended scheduled export" switch in export settings used to show "off" and hide its buttons when its read failed; it now shows the usual error state with retry.
- The "team and scope mismatch", "contractor data completeness" and "company score ranking" sections in contractor reports used to show an empty card while loading or on error; they now show the usual loading/error state (403 still hides the section as before).
- The text-bad and text-warn style classes used in error and warning lines on 11 screens were not defined in the Tailwind configuration, so the text showed uncoloured; they are now defined on the approved error and warning colours.
**Security**
- No change to permission evaluation or the contract; no migration.
