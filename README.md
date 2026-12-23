# Character Sheet

Turn a goal into a Quest. Level up a skill as you practise it. Give a habit you want to break a face and a health bar.

Free and open source. No account needed, and your sheet stays on your device unless you turn on chat or sync.

**[Try Steve’s sheet in your browser](https://character-sheet.samuelsmanuals.com/)** · **[Get the Android app](docs/install-android.md)**

Steve is made up. Use made-up entries in the demo too.

![Steve’s Skills, from the Barbarian’s “Do the hard thing” to the Monk’s “Stay with discomfort”](docs/character-sheet.png)

## Take on the Beholder

Open **Enemies**, pick the Beholder and hit **Strike**. Watch its health drop.

![Steve strikes the Beholder, taking its health from 74 to 54](docs/character-sheet.gif)

## Start your own sheet

Choose **Start my own sheet** on the welcome screen. Add one Quest you can finish today.

**Keep a backup.** Your sheet is stored in this browser or app. Use **Settings → Save a backup** before you clear site data, uninstall, switch devices or restore another file. The backup can include your chats, so keep it private.

**Restoring a backup** replaces the current sheet. If you use Drive sync, changes can reach your other devices.

## On your Android phone

[Install the Android app](docs/install-android.md) with Obtainium, which also brings you new versions. A Play Store version is coming too. The app and your browser keep separate sheets, so save a backup from one and restore it in the other to move across.

## Chat with your sheet

Chat is optional. Add your own Google Gemini key and you can talk things through and update your sheet as you go. Everything else works without it.

When you chat, your messages and details from your sheet go to Google. [Read exactly what is sent](docs/privacy.md).

<details>
<summary>Run locally</summary>

```sh
npm ci
npm run dev
```

Open the local address printed in the terminal. Add `?demo=steve` to explore the example.

```sh
npm run typecheck
npm test
VITE_DEFAULT_SHEET=steve npm run build:web
```

</details>

[Privacy](docs/privacy.md) · [Code licence (MIT)](LICENSE) · [Artwork licence (CC BY 4.0)](ASSETS-LICENSE.md)
