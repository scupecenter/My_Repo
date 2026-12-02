# Plan: S19 currencies
1. Stage 1 (this PR): list, base, editor, formatter reads it.
2. Stage 2: a currency code beside each money value (register row override of the column code, invoices, advances, budget lines, warehouse items), totals per currency.
3. Stage 3: `currency_rates` table (date, from, to, rate, who, reason; RLS on, written only by an audited definer function) and a base-currency total where every rate exists, "rate missing" otherwise.
