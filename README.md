<p align="center">
  <img src="docs/icon.svg" alt="" width="112">
</p>

<h1 align="center">Bunyomi</h1>

<p align="center">
  <strong>A free reader for manga and light novels on Windows, Linux and macOS (beta).</strong>
</p>

<p align="center">
  <a href="https://github.com/Kotatsu-Redo/Kotatsu-Redo"><img src="https://img.shields.io/badge/inspired%20by-Kotatsu--Redo-d6432a?logo=github" alt="Inspired by Kotatsu-Redo"></a>
  <img src="https://img.shields.io/badge/Windows%20%7C%20Linux%20%7C%20macOS-manga%20reader-444" alt="Windows, Linux and macOS">
  <img src="https://img.shields.io/badge/license-GPL--3.0-444" alt="GPL-3.0 license">
  <a href="https://buymeacoffee.com/djantchengamo"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-support-ffdd00?logo=buymeacoffee&logoColor=black" alt="Buy me a coffee"></a>
</p>

Bunyomi (文読み, “reading texts”) started as a desktop version of **[Kotatsu-Redo](https://github.com/Kotatsu-Redo/Kotatsu-Redo)**, the Android app by [@Kotatsu-Redo](https://github.com/Kotatsu-Redo), and was called Kotatsu Desktop until version 0.4. Many thanks to the whole team.

![The library of manga stored on the computer](docs/screenshots/library.webp)

| ![A manga page in the dark theme](docs/screenshots/manga.webp) | ![The reader in double page](docs/screenshots/reader.webp) |
| --- | --- |
| *A manga page, in the dark theme* | *The reader in double page* |

## Features

- Read manga, manhwa and webtoons online from 900+ sources
- Read light novels from LNReader plugins, with notes you can open in place, a dictionary and chapter translation
- Read your own CBZ, CBR and ZIP files and image folders, and your EPUB and PDF books as novels
- Download manga and novel chapters to read offline
- Translate the pages of a manga that has no translation in your language, with Gemini (free tier), Claude, OpenAI or a compatible service
- A reader made for keyboard and mouse, with single page, double page, right-to-left and webtoon modes
- Library with favourites, history and new chapter notifications
- AniList, MyAnimeList and MangaBaka tracking
- Import of your Kotatsu backup from Android
- Interface in English and French, following the language of your computer

## Coming from your phone

Create a backup in Kotatsu on Android, copy the `.bk.zip` file to your computer and import it from the backup section of the settings. Downloaded manga can be imported by copying their folder to the computer.

## Where your data is stored

| | Windows | Linux | macOS |
| --- | --- | --- | --- |
| Library and settings | `%APPDATA%\Bunyomi` | `~/.config/Bunyomi` | `~/Library/Application Support/Bunyomi` |
| Downloads and backups | `Documents\Bunyomi` | `~/Documents/Bunyomi` | `~/Documents/Bunyomi` |
| Image cache | `%LOCALAPPDATA%\Bunyomi\Cache` | `~/.cache/Bunyomi` | `~/Library/Caches/Bunyomi` |

If you used Kotatsu Desktop, your library and settings are moved to the new folder on first launch. Downloads and backups stay where you chose to keep them.

The macOS version is not notarized by Apple: on first launch, allow it in System Settings → Privacy & Security → Open Anyway.

## Disclaimer

- Bunyomi does not host or distribute any content. It displays what third-party sites publish, and they alone are responsible for it.
- Respect copyright and the laws of your country, and support authors and publishers by buying their work.
- This project is independent: it is not affiliated with or endorsed by the Kotatsu-Redo team or any of the sites reachable from the app.
- The app is provided without any warranty.
- The covers and pages in the screenshots belong to their authors and publishers.

## Support the project

Bunyomi is free and made on free time. If you enjoy it, you can [buy me a coffee](https://buymeacoffee.com/djantchengamo) ☕

## License

[GNU GPL v3](LICENSE)

## Acknowledgements

- [Kotatsu-Redo](https://github.com/Kotatsu-Redo/Kotatsu-Redo), whose app and icon this project builds on
- [kotatsu-parsers-redo](https://github.com/Kotatsu-Redo/kotatsu-parsers-redo), which provides access to the sources
- [LNReader](https://github.com/lnreader/lnreader) and its [plugins](https://github.com/lnreader/lnreader-plugins) (MIT), whose format the novel sources follow
- [AniList](https://anilist.co), [MyAnimeList](https://myanimelist.net) and [MangaBaka](https://mangabaka.org) (data under CC BY-NC-SA 4.0), for tracking
- [Wiktionary](https://en.wiktionary.org) (CC BY-SA), for the definitions of the novel reader dictionary
- [YACReader](https://github.com/YACReader/yacreader) and [Houdoku](https://github.com/xgi/houdoku), which inspired the reader
- The [Manrope](https://github.com/sharanda/manrope) font (SIL Open Font License)

---

[Website](https://bunyomi.pages.dev/) · [Changelog](CHANGELOG.md) · [Development](docs/DEVELOPMENT.md) · [Parity with the Android app](docs/PARITY.md)
