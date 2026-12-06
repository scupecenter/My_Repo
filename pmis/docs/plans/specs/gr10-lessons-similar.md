# GR-10 part 3: similar lessons on a site

Status: built (migration 7111, contract 0.15.7111 history bullet; no change to the version line). Part 1 (risk link, applied to template/checklist) is migration 7110; the spec is `gr10-lessons-loop.md`.

Owner decision 10 of 11: show similar lessons when a phase starts for a site of the same type or the same contractor.

- `lessons_similar(site, limit)` (read only, SECURITY INVOKER): current, not voided Lessons Learned records of the site and of sites with the same `site_type` or a shared contractor; own first, then contractor, then site type; limit 1 to 20 (default 5).
- `GET /registers/lessons-similar/{site_id}?limit=` (`listSimilarLessons`): needs the Lessons Learned view right and the region rule; unknown site, unreadable site or no site type gives an empty list.
- Web: `SimilarLessons` on the Site page, stages tab, under the stage times. Hidden when empty or when the caller has no right.
- Same contractor: a site has no contractor column; the relation is the party of its orders (`procurement_records.party_id`). Sites sharing a party with the site match too (`reason` = contractor), under the caller's Procurement view right and region rule.
- Reuse: the existing register records, `wf_actor_regions`, `app_region_read`; no new table, grant or permission rule.
