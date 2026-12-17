# Required-link gate per state (LH-13)

Settings > Register links has, for every declared link, one switch per state (In review, In approval, Approved): "Required before: <state>". One switch is one gate. Every gate is OFF by default; nothing changes until an admin switches one on, with a reason (audited, like the other link switches).

With a gate on, a record of that register cannot ENTER the state (a state change to it, or creation in it) while the link field is empty: the save is refused with 422 `validation_failed`, code `link_required`, on `/data/<field>`. Records already in the state, seeding and the migration role are not touched. Switching the gate off restores the old behavior at once.

Rollout: a gate is available for every declared link of every register (the list in the same screen), so no register is left out. Enabling any gate is a separate decision per rule.
