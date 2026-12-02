# Table link source: warehouse item

Follows the links guard (#2012). `contract_boq.warehouse_item_id` (migration 1130) is a text field that holds the warehouse item id, which the finance match already compares with the item id of the warehouse receipt lines. It was a guard baseline entry because no link typed it.

Migration 3730 (additive, no grant change) adds one source to the table link picker of 1088 and 1089: `warehouse_item`, listing the active rows of the item master (`warehouse_items`: code and name, searchable, at most 500, ordered by code). The value is the item id. It adds `contract_boq.warehouse_item_id` to `register_table_links` (same_site off). Stored values do not change; the field becomes a picker with a label.

Reused: the picker, `register_table_links`, `table_link_options` (replaced with one more branch; every earlier branch is unchanged), the Settings link list. Removed from the guard baseline: contract_boq.warehouse_item_id.

The link row is configuration. Its merge waits for the owner's yes.
