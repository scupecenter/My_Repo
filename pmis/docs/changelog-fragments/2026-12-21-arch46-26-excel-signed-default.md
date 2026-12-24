# ARCH46-26: signed Excel templates mandatory by default

`require_signed_template` now defaults on and `allow_legacy_unsigned` off (migration
999731 patches `excel_security_cfg()` and moves a stored exact-old-default pair; other
stored keys untouched). Unsigned and foreign template workbooks are refused before any
row is read, so nothing is written partially; an admin may still relax both switches
explicitly in Settings > Data > Imports > Excel security. One internal Excel engine,
unchanged. #4060 untouched.
