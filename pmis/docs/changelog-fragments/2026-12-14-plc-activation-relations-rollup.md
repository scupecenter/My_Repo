# One activation contract, life-cycle relations and board consistency (12085)

- Project creation is always a draft on the server side: `status: active` is refused on creation and on general edit, activation is an independent decision that alone moves the project to active, and `is_active` is derived from the activation decision alone.
- The switcher, the PMO board, the projects list and detail, metrics and reports read the same contract; an approved but not activated project does not show as active, and after activation it shows with the same identifier according to membership.
- Linking phase, WBS package and milestone to the project through the existing relations register, refusing a link outside the project or unauthorised, and pinning the guide version with re-review when it changes.
- Saving the gate decision through the existing door and sending its event to the one automation inlet inside the same transaction via Outbox; redelivery does not duplicate a task or notification, and consumer failure does not duplicate, hide or return the decision.
- An explicit aggregation contract: a reference date and metric version passed explicitly, with a stated exclusion reason or difference, and an automated consistency test between board and detail.
