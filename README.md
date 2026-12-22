# Character Sheet

Turn a goal into a Quest. Level up a skill as you practise it. Give a habit you want to break a face and a health bar.

**[Try Steve’s sheet](https://character-sheet.samuelsmanuals.com/)** · Use made-up entries in the demo.

![Steve’s Skills, from the Barbarian’s “Do the hard thing” to the Monk’s “Stay with discomfort”](docs/character-sheet.png)

## Take on the Beholder

Open **Enemies**, pick the Beholder and hit **Strike**. Watch its health drop.

![Steve strikes the Beholder, taking its health from 74 to 54](docs/character-sheet.gif)

## Start your own sheet

Choose **Start my own sheet** on the welcome screen. Add one Quest you can finish today.

**Keep a backup.** By default, this browser stores your sheet. Use **Settings → Save a backup** before clearing site data, switching devices or importing a replacement. The file can include your journal. Keep it private.

**Import** replaces the current sheet. If you use Drive sync, changes can reach other devices. Optional AI services can receive details from your sheet.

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

[Code licence (MIT)](LICENSE) · [Artwork licence (CC BY 4.0)](ASSETS-LICENSE.md)
