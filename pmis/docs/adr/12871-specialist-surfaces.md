# ADR: specialist PMO surfaces (PMO-25)

The internal surfaces plc-surfaces, plc-foundation, plc32, pmo14, wbs21,
perf57, plcask11, plc-external9 and report22 keep their records, but one
switch owns their visibility: `system.specialist_surfaces`, default off.
Off: routes redirect for every user and their background ticks must not run.
On: System Admins only, as before. plc-creation stays a normal workflow.

Owner of each concern: demands/gates/reports belong to PMO; WBS to pmo-wbs;
finance milestones to Finance hub; launch scenarios to Projects; content
library to PMO register templates; activation and health to Settings.
No surface may hold a decision outside its owner register.
