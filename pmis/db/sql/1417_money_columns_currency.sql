-- 1417_money_columns_currency: the money columns of Financial Advances, Invoices and Procurement name their currency (SUP-54, decision 5 item 2 of 0956).
-- Mirror: db/sql/1417_money_columns_currency.sql (kept identical to prisma/migrations/1417_money_columns_currency/migration.sql).
--
--   Each stays a number; only its options gain the format `currency` and the code LYD, so screens and exports show the
--   shared currency mark (0956) and nothing is converted. Labels, values and validation are unchanged.
--   Additive: no new table, no permission or grant change. A column already carrying a format (percentage) is untouched.
UPDATE public.register_fields
SET options = COALESCE(options, '{}'::jsonb) || jsonb_build_object('format', 'currency', 'currency', 'LYD')
WHERE field_type = 'number'
  AND (register_key, code) IN (
    ('financial_advances', 'requested_amount'), ('financial_advances', 'approved_amount'),
    ('financial_advances', 'disbursed_amount'), ('financial_advances', 'balance'),
    ('financial_advances', 'amount'),           ('financial_advances', 'returned_amount'),
    ('invoices', 'amount'),                     ('procurement', 'invoiced_total'))
  AND COALESCE(options ->> 'format', '') = '';
