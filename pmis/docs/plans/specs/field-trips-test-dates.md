# Field trips test: dates relative to today

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

The test "the plan-row dots: yellow while waiting, green when done, red when late" created its trip with fixed dates (2026-12-01 to 2026-12-03). From 2026-12-03 the trip is past, the dot is red and the test fails on every branch (seen on #1755, #1841, #1867, #1915). The helper now counts the dates from today, so it does not fail again when a fixed future date passes. The test that expects red keeps its fixed past dates. No product code changes.

The test "the plan-row dots: yellow while waiting, green when done, red when late" created its trip with fixed dates (2026-12-01 to 2026-12-03). From 2026-12-03 the trip is past, the dot is red and the test fails on every branch (seen on #1755, #1841, #1867, #1915). The helper now counts the dates from today. The test that expects red keeps its fixed past dates. No product code changes.
