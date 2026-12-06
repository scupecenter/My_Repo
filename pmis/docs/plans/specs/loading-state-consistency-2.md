# Loading state consistency, second set

Ten more loading paragraphs (single-line `common.loading`) in Lists, StreamColumns, ItemColumns, RegisterRulesPanel, RegisterColumns (2), Matrix, ColumnDialog, CustomRegisters, CustomRegistersHub now use the shared `QueryFallback`. Loading-only conditions are kept, so behaviour on success and error is unchanged. Left as they are: paragraphs with their own test id or text key, log screens (ChangeDiff), security screens.

Not verified: a rendered check.
