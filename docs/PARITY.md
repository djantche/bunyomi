# Parity with Kotatsu-Redo

State of the desktop version compared with the Android app.

## Carried over

| Area | Features |
| --- | --- |
| Sources | Catalogue, enabling, pinning, search, sorting, filters, global search, opening a link, per-source settings, sign-in, cookies |
| Site access | Cloudflare check, built-in browser, proxy, encrypted DNS, SSL bypass |
| Manga page | Chapters as a list or as covers, branches, multiple selection, choice of chapters to download, renaming, related manga, other sources and migration |
| Reader | Four modes, double page (cover alone or shifted), scaling, zoom, magnifier, rotation, page thumbnails, go to page, tap zones, keyboard shortcuts, colour correction (global or per manga), cropping, backgrounds, auto-scroll, e-ink mode, bookmarks, saving a page, incognito, full screen, keep screen on, preloading, webtoon detection, info bar |
| Library | History, favourites and categories, bookmarks, grid, cover wall, detailed cards or list |
| Offline | Download queue, import of the manga on the computer (CBZ, ZIP, ZIP-format CBR, image folders), Android downloads (folder or single archive), removal with or without deleting files, index checked at start-up |
| Tracking accounts | AniList, MyAnimeList and MangaBaka (status, score, chapters and volumes read, automatic report at the end of a chapter), with a client identifier created by the user |
| Updates | New chapters, notifications, automatic download, suggestions, statistics |
| Data | Import and export of Android-compatible backups (including settings, tap zones and statistics), periodic backup, cleanup |
| Application | Password, light, dark and pure black themes, accent colour |

## Not carried over yet

- Kitsu and Shikimori tracking
- Renamed titles in backups
- Sync server
- Community: comments, ratings, source reliability
- Discord Rich Presence, sending backups by Telegram
- Source presets, saved filters, search suggestions, quick filters
- Hidden or erased images, custom cover, alternative covers
- Reading time estimate
- Per-source download throttling, remembered sort order per source
- Navigation sections configuration
- Image optimisation proxy
- Export of statistics and settings to Android; `scrobbling` and `saved_filters` sections of backups
- RAR archives (also missing from the Android app)
- Changelog and update check
- Interface languages other than English and French
- Widgets (possible equivalent: system tray)

## Not applicable on a computer

Volume buttons, screen orientation, fingerprint.

## Differences

- Sources are updated by rebuilding the engine.
- Novels have their own space (library, updates, statistics, sources), which can be turned off in the settings. They are left out of backups, whose Android format has no place for them.
