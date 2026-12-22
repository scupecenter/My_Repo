## Isolating sign-in tests from the "new device" switch

### Changed
- Tests only, with no product change at all: the sign-in helper in the tests retries on a transient rejection and completes the emailed "new device" code step when another test suite has activated the switch on the shared database.
- The "new device" test returns the switch to its default after every test, not only at the end of the file, so parallel suites are not affected.
