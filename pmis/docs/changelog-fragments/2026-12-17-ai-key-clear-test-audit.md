- AI provider security (migration 999712): a provider key can now be cleared from Settings > AI (admin, reason,
  step-up, audited; the sealed row is deleted and the next call fails closed without a key), every connection-test
  outcome is audited with a short error code and no `ai_calls` row, and the model/embedding calls connect only to
  an address they have just checked (DNS rebinding refused) and never follow a redirect, so the key only goes to
  the checked endpoint. Extracted onto main from the stacked carriers; the stacks are not merged.
