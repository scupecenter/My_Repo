# Mobile builds prove the role companion bundle (items 104-117)

- The Android and iOS build workflows now also trigger on the web code
  that ships inside the native bundle for the role-aware companion
  (`lib/mobile.ts`, `lib/mobileRole.ts`, `lib/useMobileRole.ts`,
  `components/mobile/**`, `api/connectMobile.ts`), on pull requests and
  on main pushes, so a change to the four automatic role interfaces or
  the external-contractor isolation always gets a native build proof.
- One existing application only; no second app and no heavy web editors
  move to mobile. Only a superseded pull-request build cancels; main
  and dispatched builds always run to completion.
