## 2026-12-02 (added): AI evaluation set (within foundation 1661)
**Added**
- A set of golden cases per feature (a question and what the answer must achieve) with a runner that passes them through and gives pass/fail per case with its reasons: after switching the model or changing the wording, which case broke and why shows immediately.
- In tests it runs against a mock server with recorded answers, and against the real model it runs with the same runner from the Settings connection.
