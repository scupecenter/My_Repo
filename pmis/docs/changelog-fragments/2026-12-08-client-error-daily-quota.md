# Client errors: daily quota lowered (migration 9126)

The receiver for client errors now accepts at most 60 reports per user per day (was 300). This bounds how
many System Log alert lines one signed-in user can raise. Alert generation itself is unchanged.
