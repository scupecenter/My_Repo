## 2026-12-02 (Added): Reading a document from an image on the AI screen
**Added**
- A "Read a document" tab: you upload one image of a delivery note, a form or a sign (JPEG, PNG or WebP up to 10 MB) and the model reads it and lists its fields line by line, with the uploaded file itself as the source of the answer.
- The image is not stored in the system (only its byte count is recorded in the usage log) and does not leave the network unless the external provider is allowed. The same gate and audit.
- No new table and no new permission.
