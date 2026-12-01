# Block sending until the required photos are complete (N-100)

Where: Settings > Documents > Document types, edit a type of kind Photo. Next to "Minimum photos" there is a new box, "Block sending until the photos are complete". It is off by default and only counts when a minimum is set.

When it is on, a task cannot be sent (submitted) while a photo slot of that type holds fewer current image files than the minimum. The Send button shows what is missing (for example "P1: 2 photos"), and a send through the API, the bulk send or the lead's act-on-behalf send answers 422 `mandatory_slots_missing` with the document code.

What is not affected: slots built before the box was turned on (they keep the rules of the version they were built from), tasks accepted under the historical-load waiver, review and approval steps, and every right. Turning the box off lifts the block at once for the slots that follow the type's current rules.
