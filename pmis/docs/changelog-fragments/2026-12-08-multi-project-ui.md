# Multi Project screens: settings page, top-bar switcher, post-login picker

- Settings, Screens, Projects: the full Multi Project switch set (master switch off by default, picker after sign-in, switcher, default project, cross-project links, read-only portfolio), saved with a reason and audited.
- The project switcher shows in the top bar and the picker opens once per session after sign-in, both only while the feature and their own switch are on and the person has more than one project.
- Fixed the portfolio route in App.tsx (a broken line left by an earlier merge) and a duplicated rag settings route.
- Mock handlers and tests added; no permission, role or grant change.
