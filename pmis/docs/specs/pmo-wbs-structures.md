# WBS structures: dictionary, coding, work packages, control accounts, OBS/CBS/RBS/WPS/RACI

Migration 9921 (stacked on 9648), settings `pmo.wbs.structures`, off by default. The admin only
chooses, activates and adds data; no coding is needed to change any list below. The settings are
edited in the WBS panel (bilingual), which also carries the dictionary, the structure trees, the
control accounts and the node assignment with RACI.

- **One source for the sequence.** The workflow sequence, phases, gates, milestones and tasks are
  defined once, in the settings lists `workflow.sequence / phases / gates / milestones / tasks`
  (each entry `{code, name_en, name_ar, order}`, unique codes per list, validated on save). A WBS
  node only references a code (`workflow_step_code`, `phase_code`, `gate_code`, `milestone_code`,
  `task_ref`); when a list is defined, an unknown code is refused. Editing the lists in settings is
  the only place to edit. Dependencies themselves run on the one graph engine of the engines package;
  the WBS node links to its workflow step by code, so no second sequence exists.
- **WBS dictionary.** Every node carries `dictionary_description`, `dictionary_includes`,
  `dictionary_excludes`, `acceptance_criteria` and `owner_id`; `GET .../dictionary` returns the
  whole dictionary with RACI. `require_dictionary` / `require_owner` make them mandatory.
- **Coding.** `coding.separator / pad / auto_code / max_depth`; `GET .../coding/next` proposes the
  next child code under a parent from the highest sibling suffix (a hidden node never causes a
  reuse) and reports the depth against `max_depth`.
- **Work packages.** `node_kind` distinguishes summary, phase, deliverable, work package, control
  account, milestone and task nodes, with budget amount and currency.
- **Control accounts.** `pmo_control_accounts`: code, WBS node, OBS/CBS codes, control account
  manager (CAM), budget, earned-value method, open/closed. Linked WBS/OBS/CBS codes must exist on
  the site. A work package references its control account by `control_account_code` (must exist);
  `require_control_account` enforces it.
- **OBS/CBS/RBS/WPS.** `pmo_structure_nodes` holds the organization, cost, resource and work-package
  breakdown structures as trees per site; the kinds in use are the `structure_kinds` setting, a
  parent is a live node of the same kind on the same site, and a node references
  `obs_code / cbs_code / rbs_code / wps_code`, each of which must exist on the site.
- **RACI (RAM).** `pmo_wbs_raci` per node with roles R/A/C/I, replaced as a whole on save;
  `require_raci_accountable` enforces exactly one Accountable and at least one Responsible, also
  when the RACI set is left unchanged.
- **Notifications.** `notify.owner / notify.raci / notify.cam` (all off by default) send through the
  central `notify_emit` engine, kind `wbs_assignment`, to the owner, the Responsible/Accountable
  holders and the CAM; the actor is never notified of their own save.
- While the settings are off, every new function answers `not_found`; reads and writes reuse the
  9648 scope and the existing `overrides.reassign` grant. No new permission key. RLS is forced on
  the three new tables; only the definer functions write them.
