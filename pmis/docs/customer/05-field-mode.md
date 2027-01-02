# Field mode, phase 1

## Walkthrough

Field mode is a narrow screen (Work > Field mode) for site teams who lose signal. It is OFF by default.

1. A System Admin turns it on in Settings > Screens > Field mode. The same page sets four limits: hours a saved copy is kept (default 24), most waiting actions per device (50), largest photo (8 MB) and seconds between send attempts (60). Every save needs a reason and is audited.
2. While it is on, the menu shows Work > Field mode. Open it once with a connection: it saves your three task lists and the snags of the site you pick on this device.
3. Without a signal you can read the saved tasks and snags, take or choose a photo for a snag, and press Submit fix. Each action waits in a queue on this device and is sent when the connection returns. The queue shows what is waiting and what needs attention.
4. Sending follows the server's own rules. A photo is checked like any snag photo (format, shot type, date). A submit is sent only if the snag is still waiting for the fix; if somebody changed it meanwhile, the action is marked "needs attention" and nothing is overwritten. A failed action holds the later ones of the same snag.
5. Approval (L2) is never done offline. Approving or rejecting a fix stays online-only.
6. Signing out deletes the saved copy and the queue from the device. If actions are still waiting, you are asked first.

What is stored on the device: the app shell (never API data in the service worker), your task lists, snags and the queue, in a database named for your user. The saved lists and the queue (photos, positions, signatures and form answers included) are encrypted on the device with a key that never leaves it; signing out deletes the queue, the saved lists and the key together. Turning the setting off removes the worker and its cache.

Limits to know: the server remembers an Idempotency-Key for 24 hours in memory; a restart forgets it, then a replayed photo can be stored twice, and the reviewer can withdraw the extra one. The session still ends after 8 hours idle or 12 hours in total; queued actions are kept and sent after you sign in again.

Nearest site first: when you work on more than one site, press "Nearest first" next to the site list. The page reads the position of the device once, shows how far each site is (kilometres or miles, as set in Settings > Screens > Field mode) and picks the nearest site. The position is used on the screen only and is never saved or sent. Sites without coordinates stay at the end of the list. A System Admin can switch the distance off or change the unit in the same Settings page.
## Field forms with a signature
An admin defines the form kinds in Settings > Screens > Field forms: a code, an English and an Arabic name, whether the kind is on, whether it needs a signature, and its fields (text, long text, number, yes/no, choice; each can be required). Saving needs a reason and the step-up, like any setting.
On the Field screen, pick a site, pick a form kind, fill it and, if the kind needs it, type the signer's name and draw the signature with a finger or a stylus (undo and clear are on the pad). "Save and send" puts the form in the same outbox as photos and fixes: it works offline and is sent in order when the connection is back. Each form is sent once, even if the answer is lost and it is retried. The signature bytes are dropped from the device once the form is sent.
Who can see it: anyone with the view right on the site's region can fill and read the forms of that site. Nothing is public and nothing is deleted.

## Field forms with a signature

An admin defines the form kinds in Settings > Screens > Field forms: a code, an English and an Arabic name, whether the kind is on, whether it needs a signature, and its fields (text, long text, number, yes/no, choice; each can be required). Saving needs a reason and the step-up, like any setting.

On the Field screen, pick a site, pick a form kind, fill it and, if the kind needs it, type the signer's name and draw the signature with a finger or a stylus (undo and clear are on the pad). "Save and send" puts the form in the same outbox as photos and fixes: it works offline and is sent in order when the connection is back. Each form is sent once, even if the answer is lost and it is retried. The signature bytes are dropped from the device once the form is sent.

Who can see it: anyone with the view right on the site's region can fill and read the forms of that site. Nothing is public and nothing is deleted.

