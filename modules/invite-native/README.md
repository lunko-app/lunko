# invite-native

The Android side of «Invite to LUNKO»:

- the messengers the sheet offers (Telegram, WhatsApp, Viber, Signal, Messenger) when they are installed, with
  their own names and launcher icons, and the invite text sent straight into one of them;
- an SMS or an e-mail with the text ready;
- one phone number from the system's contact picker;
- the clipboard: the invite page copies the link before an install, and the app offers to open it after sign-in.

What it does not do:

- It never reads the address book. The system picker shows the contacts; the app receives only the number the
  person picked, and needs no contacts permission.
- It sees no other apps. Package visibility (`<queries>` in the manifest) lists only the messengers above and the
  SMS and e-mail handlers.
- It reads the clipboard only when the person taps «Open invitation». Before that it looks at the clip's
  description, which Android does not report as a read.
