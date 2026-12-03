# SL-2: Contractor and company score cards in the shared Save bar

Gap: the parallel chain (#1762) converted three Contractors-tab cards that the main chain did not. This ports them with the same `PageBarSlot` helper, rendered where the card's own Save sat, so no hook sits above an early return.

Scope: CompanyScoreSettings (`cscore`), ContractorPerfThresholds (`cperf`), ContractorRules (`cr`). Read-only readers keep no Save. Outside the shell the buttons stay. Test ids and reason dialogs are unchanged.

Not in scope: PartyTypeMap, CompanyDocumentTypes, CompanyOnboardingItems (keep their own Save, so the tab mixes both); MediaSettings (keeps its own save, see #2205); security screens. No new rights or values.
