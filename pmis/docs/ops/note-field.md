# Note field with mentions (E12)

A register column can be of type "Note with mentions" (Settings > Register columns, type list). It is long text. Typing `@` and two letters offers colleagues; picking one writes their 4-digit ID as `@1234`.

When a record is saved and a note changed, the people named in it are notified (kind `mention`, the same notice as a comment mention). Only people who can read the record are notified, by the same check a comment mention uses; anyone else is dropped silently, and an unknown number looks the same as a stranger. Saving the same text again notifies nobody.

Where: the record form of every register (side panel and full page) and the column type list in Settings.
Also in Site Master columns, task inputs and the task panel register fields (see note-field-site-master.md).

No right, field rule or read access changes. The notice follows the notification policy of the `mention` kind (Settings > Notifications).
