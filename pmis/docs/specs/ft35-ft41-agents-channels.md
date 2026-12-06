# FT-35 autonomous agents and FT-41 chat channels and calls: screens and defaults

Source: master rows FT-35 "autonomous agents" and FT-41 "chat channels + calls" (both were Report 2 LATER proposals; the deferral was lifted on 2026-12-05 and the build is in full). No spec text exists on main, so this page states the reading used. The server side is migration 8060 (PR #3320); this change adds the screens and the mock/test surface on top of it. It adds no migration, no table, no permission key and no public endpoint.

## Reading
- FT-35: agents are configurable and OFF by default. An agent is a named definition (trigger manual / schedule / event, text schedule, instructions). It can only file a proposal. A System Admin approves or rejects each proposal with a reason. Approving records the decision and runs nothing: there is no execution door, by design, until the owner asks for one.
- FT-41: channels are public (anyone signed in can join) or private (members only), with threaded messages. A call is a session record with a pasted https link and a provider name. The app never contacts a call provider. Calls are OFF by default and the server answers 409 while the switch is off.
- Everything that reaches outside the app or acts alone (calls, autonomous agents) is a Settings switch, OFF at install, changed only by a System Admin with a reason, logged.

## Screens
- Settings > Collaboration > Features: one switch per collaboration feature (canvas, templates, channels, video comments, calls, agents). Each change needs a reason (3 characters).
- Settings > Collaboration > Agents: the agent list (enable only while the master switch is on), add agent (starts off), file a proposal for an agent, and the proposal queue with Approve and Reject. The page says plainly that approving runs nothing.
- /channels: channel list, create, join, messages with replies, and the call panel (provider, https link, start, join, end) which shows the server refusal while Calls are off.

## Held for the owner (built, merge held)
- The tables, doors and switches of 8060 (new tables, RLS and grants).
- Any execution of an approved proposal, any call provider, any new permission key or public endpoint, and a sidebar entry for /channels (the nav keys are page permissions). The route works by address and from Settings only until the owner decides.

## Checks
`pages/settings/collab.test.tsx` (switch defaults, agent gate, proposal approve with nothing run, Arabic keys) and `pages/channels.test.tsx` (messages, thread reply, join, create, call refused while off).
