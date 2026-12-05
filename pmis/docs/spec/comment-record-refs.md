# Records named in comments (LNK-2)

A comment can name a record as well as a person: a site, a task, a site document, a snag, an issue, a risk or a register record (kind `record`, named by its logical id; it is read through its register's own module and shown as a label, with no link in this version). Off by default: setting `ui.features`, section `comment_refs`, key `enabled` (Settings, Screens, Interface).

- Input: the comment body of a task or a register record gains `mention_refs` (a list of `{kind, id}`, at most 20). `#site:CODE` in the text names a site by its code, like `@1234` names a person. While the setting is off the token is plain text and only explicit `mention_refs` are refused with 422.
- Rules: only the author names records. A target the author cannot read, or that does not exist, is dropped silently. Readers see a named record only if they can read it themselves (`Comment.refs`, absent when none).
- Notice: followers of a named item who can read the item and the comment get one in-app notice `record_referenced`.
- Migration 3954: NEW TABLE `comment_record_refs` (comment_id, kind, entity_id, site_id, region_id, created_at; key comment_id, kind, entity_id; cascades with its comment; row security on; written only by the definer door). New functions `comment_refs_on`, `comment_ref_target`, `comment_ref_can_read`, `comment_refs_save`, `comment_refs_read`. The data reset treats the table as MIXED, following its comment. No new permission key or role. `wf_add_comment` and `reg_add_comment` are not changed.
- Comment box picker (web): with the setting on, `#` and two letters offer the sites the writer can see (`GET /sites?q=`); picking one writes `#site:CODE`. The hint under the box says so. With the setting off nothing is offered.
- Not in this change: register records as a kind.
