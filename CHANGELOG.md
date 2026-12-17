# Changelog

## 0.5.0 — 2026-12-17

### Tracking
- MangaBaka next to AniList and MyAnimeList: link a manga or a novel, status, score and progress follow your reading. Sign in with a personal access token, or with your account when the app ships its own identifier

### Novels
- Light novels get a space of their own next to manga: sources from LNReader plugins, installed and updated from the app, and a reader with four themes, fonts, text size, spacing and width, notes opened in place, a dictionary and chapter translation
- A clearer chapter list: big numbers, titles without the repeated “Chapter N”, reading progress of the current chapter, read chapters dimmed, a counter and a button to jump to where you stopped
- Long novels are split in collapsible groups of 50 chapters
- Download novel chapters to read them offline, illustrations included
- Import your EPUB and PDF books: chapters come from the table of contents, the bookmarks or the chapter titles printed on the pages, with the cover, illustrations and footnotes of EPUB files. PDF files need real text: scanned pages cannot be read
- Books protected by DRM (Adobe, Readium LCP, Apple) and password-protected PDF files are refused with a clear message, instead of showing unreadable text
- Novels from LNReader plugins no longer move to the manga space once the source catalogue has loaded

### New name
- Kotatsu Desktop is now Bunyomi. Your library and settings are moved automatically on first launch; downloads and backups stay where they are
- Backups made under the old name still count when old ones are cleaned up

## 0.4.0 — 2026-12-10

### Smaller downloads
- Much lighter downloads: the Windows installer goes from 224 MB to 147 MB, the AppImage from 268 MB to 169 MB and the Linux archive from 255 MB to 161 MB
- Only the English and French files of the browser engine are bundled

### macOS (beta)
- Disk images for Apple Silicon and Intel Macs
- Signed without an Apple Developer ID: macOS asks for confirmation on first launch, and updates are downloaded by hand

## 0.3.0 — 2026-12-07

### Page translation
- Translate the pages of a manga that has no translation in your language, from the reader (Y key)
- Choice of service: Gemini (free tier), Claude, OpenAI, or any OpenAI-compatible service (OpenRouter, Mistral, Ollama…), each with its own key
- Translations that follow the series, a glossary of its names and the previous pages
- Bubbles repainted to their exact shape, with the translated text fitted inside
- Original text one key away (U), page translated again on demand, editable glossary
- Translated pages kept on the computer, readable offline, with an option to delete them
- Usage of the day and remaining quota in the settings
- More than 70 target languages, searchable

### Library and chapters
- Volumes told apart from chapters, including bundled volumes (ranges, N-in-1, omnibus)
- Optional simplified chapter names
- Local folders listed in reading order: volumes first, then later chapters
- Richer chapter list and covers grid, with first pages fetched online
- Edit manga information by hand, or from AniList or a source
- Find the continuation of an imported manga on a source and download what follows your files
- Filters and sorting on the On this PC page

### Interface
- New startup screen and manga opening animation that wait for the visible covers
- Sticky page headers
- Download speed, progress and time left
- Lighter thumbnails for WebP and AVIF pages
- Buy Me a Coffee link in the settings

## 0.2.0 — 2026-12-07

- Linux archive for Flathub packaging
- Screenshots in the README

## 0.1.0 — 2026-12-06

- First release: manga reader for Windows and Linux
- Online sources, local CBZ, CBR, ZIP files and image folders, downloads
- Single page, double page, right-to-left and webtoon reading modes, detached reader
- Favourites, history, new chapter notifications, AniList and MyAnimeList tracking
- Import of Kotatsu backups from Android
- Interface in English and French
