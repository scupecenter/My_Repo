## 2026-12-06: The bulk site-creation test waits for the preview row before checking it
**Changed**
- The "uploads the file and shows a preview of the rows" test was checking the Arabic-name cell in the batch preview as soon as another counter appeared, so it failed on a slow runner because the preview row had not been rendered yet; it now waits for the row itself to appear first. The system's own behavior does not change.
