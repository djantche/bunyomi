<p align="center">
  <img src="docs/icon.svg" alt="" width="112">
</p>

<h1 align="center">Bunyomi</h1>

<p align="center">
  <strong>A free, open source reader for manga and light novels.</strong><br>
  Windows · Linux · macOS
</p>

<p align="center">
  <a href="https://github.com/djantche/bunyomi/releases/latest"><img src="https://img.shields.io/github/v/release/djantche/bunyomi?color=d6432a&label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/license-GPL--3.0-444" alt="GPL-3.0 license">
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20Linux%20%7C%20macOS-444" alt="Windows, Linux and macOS">
  <a href="https://buymeacoffee.com/djantchengamo"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-support-ffdd00?logo=buymeacoffee&logoColor=black" alt="Buy me a coffee"></a>
</p>

<p align="center">
  <a href="https://bunyomi.pages.dev/">Website</a> ·
  <a href="https://github.com/djantche/bunyomi/releases/latest">Download</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="docs/DEVELOPMENT.md">Development</a>
</p>

Bunyomi (文読み, “reading texts”) brings manga, manhwa, webtoons and light novels together in a single desktop app: one library, one reader, online sources or your own files, with offline downloads, translation and reading tracking.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/library-dark.webp">
  <img src="docs/screenshots/library-light.webp" alt="The Bunyomi library" width="100%">
</picture>

## Features

**Manga, manhwa and webtoons**

- Read online from more than 900 sources, with search, filters, suggestions and notifications for new chapters
- Read your own CBZ, CBR and ZIP files and image folders, sorted in reading order with volumes told apart from chapters
- A reader built for keyboard and mouse: single page, double page, right-to-left and webtoon modes, zoom, slideshow and a detached window
- Translate the pages of a series that has no translation in your language, with Gemini (free tier), Claude, OpenAI or any compatible service. Bubbles are repainted and the text fitted inside, with a glossary that keeps names consistent across chapters

**Light novels and books**

- A space of its own for novels, with its own library and sources: more than 390 sources in 17 languages
- Import your EPUB and PDF books, with their cover, illustrations and footnotes. Books protected by DRM are refused with a clear message
- A reader made for long texts: four themes, fonts, text size, spacing and width, notes opened in place, a dictionary and chapter translation

**Library**

- Favourites, categories, history, bookmarks and statistics
- Download manga and novel chapters, illustrations included, to read without a connection
- AniList, MyAnimeList and MangaBaka tracking
- Backups, and import of an Android backup (`.bk.zip`)
- Interface in English and French, following the language of your computer

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/manga-dark.webp">
        <img src="docs/screenshots/manga-light.webp" alt="A manga page with its chapters">
      </picture>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/reader-dark.webp">
        <img src="docs/screenshots/reader-light.webp" alt="The reader in double page mode">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/novels-dark.webp">
        <img src="docs/screenshots/novels-light.webp" alt="The novel library">
      </picture>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/novel-reader-dark.webp">
        <img src="docs/screenshots/novel-reader-light.webp" alt="The novel reader">
      </picture>
    </td>
  </tr>
</table>

## Installation

Download the latest version from the [Releases page](https://github.com/djantche/bunyomi/releases/latest).

| System | File |
| --- | --- |
| Windows 10 and 11 (64-bit) | Installer (`.exe`) |
| Linux | AppImage, which runs on most distributions without installing; or the `.tar.gz` archive |
| macOS (beta) | Disk image (`.dmg`) for Apple Silicon or Intel |

The app updates itself on Windows and with the Linux AppImage (Settings → About).

The macOS version is not notarized by Apple: on first launch, allow it in System Settings → Privacy & Security → Open Anyway.

To build it yourself, see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Your data

| | Windows | Linux | macOS |
| --- | --- | --- | --- |
| Library and settings | `%APPDATA%\Bunyomi` | `~/.config/Bunyomi` | `~/Library/Application Support/Bunyomi` |
| Downloads and backups | `Documents\Bunyomi` | `~/Documents/Bunyomi` | `~/Documents/Bunyomi` |
| Image cache | `%LOCALAPPDATA%\Bunyomi\Cache` | `~/.cache/Bunyomi` | `~/Library/Caches/Bunyomi` |

Everything stays on your computer: there is no account and no tracking. Bunyomi was called Kotatsu Desktop until version 0.4; if you used it, your library and settings are moved to the new folder on first launch, and downloads and backups stay where you chose to keep them.

## Disclaimer

- Bunyomi does not host or distribute any content. It displays what third-party sites publish, and they alone are responsible for it.
- Respect copyright and the laws of your country, and support authors and publishers by buying their work.
- This project is independent and is not affiliated with or endorsed by the sites reachable from the app.
- The app is provided without any warranty.
- The covers and pages in the screenshots belong to their authors and publishers.

## Support

Bunyomi is free and made on free time. If you enjoy it, you can [buy me a coffee](https://buymeacoffee.com/djantchengamo) ☕

Bugs and ideas are welcome in the [issues](https://github.com/djantche/bunyomi/issues).

## License

Released under the [GNU GPL v3](LICENSE).

## Acknowledgements

Thanks to the projects Bunyomi builds on: [Kotatsu-Redo](https://github.com/Kotatsu-Redo/Kotatsu-Redo) and its [parsers](https://github.com/Kotatsu-Redo/kotatsu-parsers-redo) for the manga sources, and [LNReader](https://github.com/lnreader/lnreader) and its [plugins](https://github.com/lnreader/lnreader-plugins) (MIT) for the novel sources.

Also: [AniList](https://anilist.co), [MyAnimeList](https://myanimelist.net) and [MangaBaka](https://mangabaka.org) (data under CC BY-NC-SA 4.0) for tracking, [Wiktionary](https://en.wiktionary.org) (CC BY-SA) for the dictionary, [YACReader](https://github.com/YACReader/yacreader) and [Houdoku](https://github.com/xgi/houdoku) for inspiring the reader, and the [Manrope](https://github.com/sharanda/manrope) font (SIL Open Font License).
