# Authority & Tolerance Matrix (12705)

One settings-engine key, `governance.authority_matrix` (off by default),
defines per decision kind who approves, who recommends, who is notified,
and the financial and time tolerance inside which PMO may decide; beyond
tolerance, and for gates always, the steering committee decides. Edited
from the PMO governance settings form with a reason, written only through
`admin_save_setting`, enforced in the PMO decision register and in steering
delegation routing. Absence delegations never widen a row.
