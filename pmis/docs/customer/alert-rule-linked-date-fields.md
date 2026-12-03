# Warn on a date of a linked record

An alert rule of the kind "A date approaches" can watch a date field of a record the register links to. For example, a GECOL row can warn on the PR date of the procurement order it names.

This is off by default. A System Admin turns it on in Settings, Alerts, Rules with the "Linked record date fields" switch, which asks for a reason. While it is on, the date field list of that rule kind also offers the dates of linked records, shown as "lk_<link field>__<target field>". One hop only: a rule cannot follow a link of a link.

If the switch is turned off later, rules already using a linked date simply find no date and stay quiet; the rule itself keeps working once the date field is changed back.
