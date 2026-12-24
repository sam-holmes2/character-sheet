# Privacy

Character Sheet keeps your sheet on your device. There is no account, no advertising and no tracking, and the maker cannot see your sheet or your chats.

Some optional features send information elsewhere. This page says what goes, where and when.

_Last checked against the app: 23 December 2026._

## What stays on your device

Your sheet, chats, settings, what the app remembers about you, and recent safety copies are stored in the app, or in your browser if you use the web version. If you add a Gemini key, that is stored there too.

- **Clearing it:** uninstalling the Android app, or clearing this site's data in your browser, deletes everything stored there.
- **Backups:** the Android app is left out of Android's own backup. **Settings → Save a backup** makes a file with your sheet, chats, settings and earlier copies. Keys and sign-ins are left out. The file is not encrypted, so keep it somewhere private.

## If you chat using a Gemini key

Chat is optional. It works only after you add your own Google Gemini key. Messages then go straight from your device to Google, not through a server of ours.

Each time you send a message, Google receives your key, the message, and what the app needs to answer:

- recent messages from this chat, and summaries of earlier ones
- your name, Main Quest, skills, enemies, allies, values, needs, up to 60 Quests and your last Check-in
- relevant notes from **What I know about you**, how you like the app to talk to you, and your note on how to coach you unless you keep that private
- up to three past journal entries, Check-in notes or things it knows about you, when your message mentions a person, date or skill in them. Your device picks them, and leaves out any that name something you marked sensitive or that look private, such as health, grief, relationships or money. It goes by words, so it can miss one
- the date and time

Skills, enemies and Quests marked sensitive are left out of the sheet details. **Anything you type in chat is still sent**, however private. Marking something sensitive later does not take back what Google already has, and earlier messages about it may still be sent when you carry on that chat. The app then shows any notes that seem to be about it, so you can forget them. Your Main Quest, allies, values, needs and Check-in have no sensitive setting, so they are sent too. The app asks before it remembers something sensitive. If you say yes, that note can be sent in later chats.

For most messages, the app first asks Google a quick extra question, so it can bring up the right thing it knows about you. That sends your message, the reply before it and some of those notes. It is skipped for very short messages and when you sound at risk.

**Messages from the app (Android).** If you let the app message you first, it also asks Gemini to write those messages ahead of time. That sends sheet details, notes and a summary of your last chat, even when you have not just typed something. You can turn this off.

**What Google does with it** depends on your key and where you live. On free keys, Google's terms allow it to use what you send to improve its products, and people may read it. Different terms apply to paid keys, and in the UK, the European Economic Area and Switzerland. Google also requires you to be 18 or over. Read the [Gemini API terms](https://ai.google.dev/gemini-api/terms) before adding a key.

To stop, remove your key in **Settings**. That does not delete what Google has already received.

## If you use another AI app

You can copy a set of questions into another AI app and paste its answer back. What you type there is covered by that company's privacy terms. The app uses the answer you paste to fill in your sheet, and keeps a copy on your device with your past chats.

## If you use an AI running on your own device

**Advanced** lets you connect chat to Ollama or LM Studio running on the same device. Your messages and sheet details go only to that program. The app does not accept an address on another device.

## If you sync with Google Drive

Drive sync is optional and is offered only in the web version for now. It saves your sheet and the changes you make, **including items marked sensitive**, to a Character Sheet folder in your own Google Drive.

- The app asks for access only to files it created, not the rest of your Drive.
- The files are not end-to-end encrypted, so Google can technically read them.
- Chats and what the app remembers about you are not synced.

To stop, remove Character Sheet's access in your [Google Account](https://myaccount.google.com/connections). You can delete the folder from Drive yourself.

## Reminders

On Android, reminders are set on your phone and need no server. In the web version, **Advanced** lets you add the address of your own notification server. If you do, it receives the times and days of your timed Quests, without their names, and what it needs to reach your browser. Your browser maker's notification service passes the reminders on. Nothing is sent unless you add an address.

## Visiting the website or downloading the app

The web version is hosted by Cloudflare, and the Android app is downloaded from GitHub. Like any website, they receive basic details such as your IP address. Your sheet is not part of that. See the privacy policies of [Cloudflare](https://www.cloudflare.com/privacypolicy/) and [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## If you write feedback

**Tell the maker what you think**, in Settings, opens a box for your words. The app does not send them anywhere: you can copy them and post them yourself on the app's public page, which anyone can read. What you write stays in the app's memory until you close the app.

## Seeing, changing and deleting your information

You can edit your sheet, change or forget anything in **What I know about you**, and delete past chats inside the app. The maker holds no copy, so cannot look up, restore or delete your information for you.

## Questions

[Open an issue on GitHub](https://github.com/sam-holmes2/character-sheet/issues). Issues are public, so leave out anything private.

If what the app sends changes, this page will change with it. Earlier versions stay in the project's history.
