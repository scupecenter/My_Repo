# Typed contract value (amount + currency) on the contract record

The contract record of the Contractors register (record type contract, projected into `external_party_contracts`) had dates and status but no amount. Migration 1053, contract 0.15.1058, additive.
- Register fields `contract_value` (number) and `contract_currency` (list `Currency`) in the Contract section. The currency list is a normal list catalogue (LYD, USD, EUR): add, edit and disable values in Settings > Lists. No new Settings screen; the register fields can be edited in the register settings like the other fields.
- `external_party_contracts.amount` and `.currency` (nullable), copied by the approval trigger of the Contractors register; the validation accepts the two keys. Both functions are patched by their stored text, never replaced whole.
- `GET /finance-hub/budget` party lines gain `contract_value` (sum of the active contracts in the budget currency) and `contract_other_currency` (count of active contracts in another currency, not converted). The Finance hub table shows both next to the party name. Same reader rule as the report.
- Not in this PR: PO value as committed cost (#645, next), committed vs invoiced view (Finance hub controller). No second budget calculation; the contract value is shown as reference next to the planned budget, not added to the actual cost.
- Rollout: contractor and supplier lines of the Finance hub table. Site lines: no contract value (a contract is per company). Remaining in the stack: PO committed cost, equipment cost, rates, editable categories and rate roles.
