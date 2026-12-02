# Plan markup pins

Status: draft. Contract 0.15.2400, migration 2400 (plan sheets, pins and markups; mirror `db/sql/2400_plan_markup_pins.sql`).

Adds markup on top of uploaded plan sheets: the plan is a sheet (PDF page or image), and pins with markup geometry sit on it so teams can point at exact spots on the drawing.

## What it does

- **Plan sheets**: uploaded plan pages (PDF or image) with a name and an ordering.
- **Pins**: a pin is a point (x, y) on a sheet. A pin can carry a title, notes, and a status, and links to the work item it is about.
- **Markups**: shapes attached to a pin or free-standing on the sheet (arrow, rectangle, freehand, text), stored as geometry plus style (color, stroke).
- Pins and markups are **archived, never deleted**, so history and audit keep every version.

## Feature flag

- The UI sits behind `ui.features.plan_markup` (off by default). The API accepts the calls regardless; the flag only hides the entry points until rollout.

## Rules

- Coordinates are normalized to the sheet (0..1), so a pin stays in place when the sheet renders at a different zoom or size.
- Region rules: markup data lives in the project region with the rest of the plan data.

## Contract

- Contract label `0.15.2400`; the Versions-list line is updated, `info.version` stays as it is.

## Out of scope

- The plan-viewer UI itself (behind the flag).
- Deleting markups or sheets.
