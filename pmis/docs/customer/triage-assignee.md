# Triage assignee

When a new Issue or Change Control record lands in intake review, the assignment rules can offer it to one reviewer, so it does not wait for "someone".

## Set it up
1. Open Settings > Alerts > Automation > Assignment rules and add a rule for records: pick the register (Issue Log or Change Control), optionally a region, the level "approve", and the person.
2. The person must be a reviewer (L2) of that register in the Responsibility Matrix. A person who is not eligible is skipped.

## What the person sees
- A notification "A record waits for your triage".
- In the register, the filter "Triage assignee > Assigned to me" lists their queue.
- In the record, the intake panel says "Offered to <name> by the assignment rules".

## What it does not do
- It never accepts, rejects, merges or defers a record. A reviewer decides, as before, and any reviewer (L2) can decide, not only the person named.
- No rule, or no eligible person: nothing is stored and nobody is notified.
- It does not change who may do what.
