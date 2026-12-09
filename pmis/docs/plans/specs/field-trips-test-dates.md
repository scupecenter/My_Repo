# Field trips test: dates relative to today

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

The test "the plan-row dots: yellow while waiting, green when done, red when late" created its trip with fixed dates (2026-12-01 to 2026-12-03). From 2026-12-03 the trip is past, the dot is red and the test fails on every branch (seen on #1755, #1841, #1867, #1915). The helper now counts the dates from today, so it does not fail again when a fixed future date passes. The test that expects red keeps its fixed past dates. No product code changes.

The test "the plan-row dots: yellow while waiting, green when done, red when late" created its trip with fixed dates (2026-12-01 to 2026-12-03). From 2026-12-03 the trip is past, the dot is red and the test fails on every branch (seen on #1755, #1841, #1867, #1915). The helper now counts the dates from today. The test that expects red keeps its fixed past dates. No product code changes.

## Done (verified 2026-12-09)

- field-trips.test.ts computes the trip dates from today (new Date / setDate)
- the red-expecting test keeps fixed past dates
- test-only, no product code change
