# Spec: default card fields per register board (0993)

- Settings > Screens > Interface > Fields on the cards of a register board: per register, up to 4 of the fields the register lists, stored in the `ui.features` section `board_cards` (default none).
- A register board opens with these fields unless the person chose their own in the Card fields menu (`cf` in the link and in saved views; `cf=-` is the person's own none).
- The editor (`BoardCardsEditor`) reads the same field list as Settings > Registers, so only listed fields are offered.
- Migration 0993 patches `ui_features_seed()` and `ui_features_validate()` in place; no new table.
