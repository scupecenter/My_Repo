## 2026-12-08: Library templates: linear reading instead of quadratic regular expressions
**Security fix**
- Reading a form template (up to 3 MB, admin only) used lazy regular expressions, so a template with an unclosed `{{` (or an unclosed tag or `url(` in the sanitiser) took quadratic time that stalls the server. Reading is now by linear scanning (indexOf) in the renderer, the HTML sanitiser and the template check, with the same result for every valid input (compared on twenty thousand random inputs). Nesting deeper than 32 levels is dropped and reported. No new table and no new permission.
