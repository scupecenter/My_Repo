# Report notice to company contacts

A report can be announced to the saved contacts of a company (for example a contractor), not only to people of the system. This is **switched off by default**.

## Turn it on (System Admin)
1. Open Settings > Data > Reports > "Send to company contacts".
2. Press "Switch on", write the reason and confirm. The change is audited. Pressing "Switch off" stops it again at once.

## Send
1. In the Report Center press "Send by email". Under "Company contacts" pick a company and tick its contacts (up to 20 in all). Only active contacts with an email address are offered.
2. The contact gets a short text notice: the report name, the as-of time and your note. It has **no figures, no file and no link**, because a contact has no sign-in. Share the figures by the usual route.
3. The send is in the delivery log with the status of each contact.

> **Extras (2026-12-04, migrations 4121 to 4124):** a send can also carry the report text or one attached file (PDF, Excel or an upload, all off by default in Settings), and the executive weekly pack joins the sendable reports. **Figures (2026-12-06, migration 4125):** the text form is a notice without figures by default; a System Admin can switch the score figures on in Settings (`figures_in_body`). Sending and previewing a file are export actions: the export lock applies.

## Schedules
A schedule can name contacts too. While the switch is off the schedule is saved and runs for the system users only; the run records "Company contacts skipped" in its last message.
