## UI-2: default name in the static title and push notification

### Change
- The static tab title in `index.html` and the push notification title in `sw.js` stay on the default name "Sham PMIS"; any new naming from Settings > Identity is applied at runtime.
- The `staticTitle.test.ts` test pins the name in both places, and the `sw.js` comment is in generic wording.
