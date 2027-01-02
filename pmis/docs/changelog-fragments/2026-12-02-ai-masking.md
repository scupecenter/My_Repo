## 2026-12-02 (Added): Masked fields do not enter the AI context
**Added**
- The shared masked-fields list (Settings > Masked fields) now applies on the AI side: any field in the list with scope "AI" or "both" is removed entirely from the text sent to the model in all features (draft, summary and data quality), and no placeholder is put in its place.
- The sources you see under the answer do not change; the mask protects only what leaves to the provider. No new table and no new permission.
