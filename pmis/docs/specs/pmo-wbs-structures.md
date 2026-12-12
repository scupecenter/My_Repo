# WBS structures: dictionary, coding, work packages, control accounts, OBS/CBS/RBS/RACI

Migration 9921 (stacked on 9648), settings `pmo.wbs.structures`, off by default. The admin only
chooses, activates and adds data; no coding is needed to change any list below.

- **One source for the sequence.** The workflow sequence, phases, gates, milestones and tasks are
  defined once, in the settings lists `workflow.sequence / phases / gates / milestones / tasks`
  (each entry `{code, name_en, name_ar, order}`). A WBS node only references a code
  (`workflow_step_code`, `phase_code`, `gate_code`, `milestone_code`, `task_ref`); when a list is
  defined, an unknown code is refused. Editing the lists in settings is the only place to edit.
- **WBS dictionary.** Every node carries `dictionary_description`, `dictionary_includes`,
  `dictionary_excludes`, `acceptance_criteria` and `owner_id`; `GET .../dictionary` returns the
  whole dictionary with RACI. `require_dictionary` / `require_owner` make them mandatory.
- **Coding.** `coding.separator / pad / auto_code / max_depth`; `GET .../coding/next` proposes the
  next child code under a parent.
- **Work packages.** `node_kind` distinguishes summary, phase, deliverable, work package, control
  account, milestone and task nodes, with budget amount and currency.
- **Control accounts.** `pmo_control_accounts`: code, WBS node, OBS/CBS codes, control account
  manager (CAM), budget, earned-value method, open/closed. A work package references its control
  account by `control_account_code`; `require_control_account` enforces it.
- **OBS/CBS/RBS.** `pmo_structure_nodes` holds the organization, cost and resource breakdown
  structures as trees per site; a node references `obs_code / cbs_code / rbs_code`.
- **RACI (RAM).** `pmo_wbs_raci` per node with roles R/A/C/I, replaced as a whole on save;
  `require_raci_accountable` enforces exactly one Accountable.
- While the settings are off, every new function answers `not_found`; reads and writes reuse the
  9648 scope and the existing `overrides.reassign` grant. No new permission key.
