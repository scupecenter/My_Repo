## 2026-12-12 (SettingsUI-5): Screens outside Settings, label undo, and alert banners
**Added.** When a personal label is put on a record or removed from it, a message appears stating what happened with an "Undo" button that performs the opposite on the same record. The action slot in notifications already exists in the system, so there is no change to it.

**Changed.** The note about admin-owned fields in "My profile" and the "direct approval" warning in historical-data import became a unified banner (`InfoBanner`) in the yellow alert tone with an icon, with the same text. The save bar (`SaveBar`), the change recorder, the stars, and the countdown for high-risk confirmations (5 seconds by default, read from the server countdown preference when it arrives in S2-5) became shared components.

**Excluded, with reason.**
- An "Undo" button on approval and rejection: there is no reverse operation on the server (approval moves the record to a state it does not leave), and delaying execution for undo changes the meaning of approval, so it does not work.
- The maintenance message and freeze screen: part of the sign-in screen, and the sign-in mechanism is outside this change.
