# Single owner per PMO concern (PMO8-20261214-05)

One writer/owner per concern; every other carrier is a read-only consumer.
Business case, benefits and exception-and-benefit are owned by
`pmo-benefits`; governance routing by `pmo-governance`; dynamic
reprioritization by `pmo-allocation`; PMO features settings by
`pmo-features`. The registry and claim checker live in
`pmo-governance/ownership.rules.ts` (`resolveOwner`, `mayWrite`,
`ownershipErrors`): a second writer claim or an unknown concern is an
error, never a silent fork. Existing duplicate computations in consumer
carriers are read-only views over the owner's records and must not write.
