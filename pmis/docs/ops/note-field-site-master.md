# Note type in Site Master columns and task inputs (E12 follow-up)

The "Note with mentions" type (see note-field.md) is now also a value type of:
- a task input: Settings > Template mapping, field Type "Note with mentions". Its Site Master cell and its task field open a long text box; typing `@` and two letters offers colleagues and writes their 4-digit ID as `@1234`.
- a Site Master column: Studio > Columns, type "Note with mentions".
- a register note field shown in the task panel (write-through field): it opens the same note box.

When a task input value is saved and a note changed, the people named in it are notified (kind `mention`), only if they can read the site (the same check a task comment mention uses). Anyone else is dropped silently. Saving the same text again notifies nobody. A note is stored and checked as text (up to the same length as other text inputs).

Where it applies (all similar places): register record form (1100), grid cell and bulk-set editors (shared field input), Site Master cell editor, task panel register fields, Template mapping, Studio columns. Nothing else edits a typed text value.
No right, field rule or read access changes.
