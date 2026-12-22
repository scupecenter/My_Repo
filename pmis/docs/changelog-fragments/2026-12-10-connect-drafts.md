# Drafts in Connect

- Editor text is saved automatically per conversation: while typing, the browser sends the draft after the quiet delay the admin sets (default one and a half seconds), the draft syncs across your devices, and the editor opens on it when you return to the conversation with the cursor at the end of the text.
- A "Draft:" label with a snippet of the text appears beside the conversation in the list until you send it or clear it, and sending clears the draft from the server at the same moment.
- Clearing the text manually clears the draft; an empty draft is never saved at all. Even in an archived or muted conversation you can clear your draft, but new typing is refused with a clear message.
- When the connection drops, the draft waits in the browser and syncs when it returns or at the next save, and the last typing wins.
- Your staged attachments are saved with the draft, restored when it is opened, and sent with the message.
- The draft is personal and private to its owner: no other party in the conversation sees it or any label about it, and reading it is restricted to its owner's permission alone at database level.
- A maximum draft length set by the admin (default 10,000 characters), and exceeding it is refused with a clear message.
- All of this is behind a new key in Settings > Connect > Drafts, disabled by default: enablement, save delay, and character limit. Every change is documented with a reason.
