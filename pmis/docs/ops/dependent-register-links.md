# Dependent register links

Migration 1155 declares five register links that were skipped when their target register was not installed yet:

- hse_indicators.ncr_record_id to ncr_capa
- site_leases.stakeholder_id to stakeholder_directory
- om_tickets.warranty_record_id to warranty_dlp
- material_reconciliation.boq_record_id to contract_boq
- lessons_learned.ncr_record_id to ncr_capa

Each link is declared only when its source field and target register exist and it is not declared yet, so the migration is safe to repeat and does nothing where the register migrations ran in number order. Enforcement stays off. Turn it on per link in Settings > Register links after the orphan check. No new table, no permission change.
