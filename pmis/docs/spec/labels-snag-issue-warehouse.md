# Labels on snags, issues and warehouse items (CP-02)

Migration 4129 extends personal labels (0740, 1446) to three more kinds: `snag` (a QC snag id), `issue` (an Issue
Log record id) and `warehouse_item` (a warehouse item id).

Everything works exactly as for the existing kinds: the label and its links belong to the person who made them,
nobody else sees them, no access is widened; at most 30 active labels; hide, never delete. The context (register
key) stays for `register_record` only: assigning with a context on the new kinds is 422.

Pickers: the snag card on the site page, each realised-issue row of the risk drawer, and a Labels column of the
warehouse items table. My Labels lists the three kinds like the others. The screens keep reading the snag, issue or
item through their own checks; a label never grants access.
