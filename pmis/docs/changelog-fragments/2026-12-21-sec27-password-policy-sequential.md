# SEC27-2: password policy blocks sequential passwords (#3902)

- `block_sequential` joins the `password.policy` setting (migration 9638), on by default and editable in
  Settings > Security > Password policy with reason, step-up, If-Match and audit, like the rest of the policy.
- Long ascending/descending and keyboard sequences are refused; common-password blocking now also folds
  leet spellings, so P@ssw0rd meets the same list as password.
