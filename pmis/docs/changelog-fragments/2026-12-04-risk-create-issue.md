## 2026-12-04: Create-issue button from a materialised risk
**Added**
- On the page of an approved risk whose status is Materialized, a "Create issue" button creates a draft issue for each affected site (from the affected-sites list, otherwise from the textual site codes) that has no issue for this risk. The issue carries the risk link so it shows on its page, and a second click duplicates nothing. Saving runs with the user own permissions (create in the Issue Log and the Matrix), with no new table and no permission change.
- In the Risk Register the next review date shows in red when it has passed, unless the status is Closed, until the user saves their own formatting rules in the layout panel.
