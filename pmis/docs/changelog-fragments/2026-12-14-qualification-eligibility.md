# Qualification eligibility guard (#3868)

Critical skills (named in the stored allocation setting, guard off by
default) now require a competency valid through the allocation end at
request, commit and reassign; expired or missing qualifications are
refused with a named code. Eligibility verdict on the skills door,
rules module and tests; migration 9669 expanded in place.
