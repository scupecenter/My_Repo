Connect Mobile release readiness: signing, store-listing, version/update
and marketplace card-state settings (off by default, metadata only — secret
material stays sealed as CI secrets), with Android/iOS workflows that build
the official signed packages when those secrets exist and the test/unsigned
packages until then.
