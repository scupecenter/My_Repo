# Connect Mobile + voice surface

Surface: `/ai/design48/mobile` (Connect Mobile panel + typed operations).
Settings: stored hierarchical `ai48.mobile` (voice on/off, confidence threshold, confirm phrase, declared dialects, noise warning, rate, raw-audio retention days (0 default, no training use), provider local/external with highly-sensitive local-only, voice surfaces, quick-access entry, data saver, device byte/item limits and expiry, QC required fields, report share roles, capabilities, language/dialect).
Operations: ask-mobile, voice-mobile, quick-access, report-mobile, report-dialogue, record-qc, device-limits, mobile-capabilities, slow-network-plan, session-continuity, voice-dictation, voice-dialect-noise, voice-command, voice-confirm, voice-read, voice-privacy, voice-provider, voice-surfaces, voice-stop.
Gates: real permission grid per item module, server-derived scope, forged body scope rejected, records linked with events/audit/outbox, voice action confirmation separate from execution.
