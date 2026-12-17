# Development

## Requirements

- Node.js 24 or later
- JDK 17 to build the source engine (`/usr/lib/jvm/java-17-openjdk` is detected, otherwise set `JDK17_HOME`)

## Commands

| Command | Effect |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run build` | Build the engine, the interface and Electron |
| `npm start` | Run the built application |
| `npm run dev` | Development with hot reload (after one `npm run engine`) |
| `npm test` | Unit tests |
| `npm run typecheck` | Type checking |
| `npm run dist` | Installable package with a trimmed Java runtime: `.exe` on Windows, AppImage and `.tar.gz` on Linux |

Each package is built on the system it targets. `BUNYOMI_DATA_DIR=<folder>` runs the app on a test profile.

## Releases

Set `version` in `package.json` and add the version to the `<releases>` of `flatpak/io.github.djantche.bunyomi.metainfo.xml`, then push the matching `v*` tag. GitHub Actions builds the AppImage, the Linux archive and the Windows installer and creates a draft release with these files, to publish from the Releases page. Running the “Release” workflow by hand from the Actions tab only keeps the files as artifacts. The AniList client ID comes from the `ANILIST_CLIENT_ID` repository variable.

The app updates itself from these releases (Settings → About, on by default): `electron-updater` reads `latest.yml` / `latest-linux.yml` from the latest *published* release, so a draft is ignored until published, and only builds made after this was added can update. It works from the installer on Windows and from the AppImage on Linux. To try an update without publishing, build two versions, serve the output folder over HTTP and start the older one with `BUNYOMI_UPDATE_URL=http://127.0.0.1:8099`.

### Flathub

`flatpak/` holds the `.desktop` file and the AppStream metadata. They are embedded with the icon in the `.tar.gz` of the release (`extraFiles` in `electron-builder.yml`), the archive that the Flatpak repackages. The Flatpak updates through Flathub, so the built-in updater stays off there.

## Layout

| Folder | Content |
| --- | --- |
| `engine/` | Source engine: the `kotatsu-parsers-redo` Kotlin library in a Java process |
| `electron/` | Main process: SQLite database, downloads, backups, local library, tracking, built-in browser |
| `src/` | Next.js interface (static export) and Tailwind CSS |
| `shared/` | Shared types and translations |
| `tests/` | Unit tests |

## AniList, MyAnimeList and MangaBaka client IDs

Put `ANILIST_CLIENT_ID=…`, `MAL_CLIENT_ID=…` and `MANGABAKA_CLIENT_ID=…` in a `.env` file at the root before building: they are embedded in the app, so users only have to sign in. The redirect URL of both clients must be `http://localhost/kotatsu-desktop`. Without an ID, the app asks each user for their own. Client secrets are never needed. For MangaBaka, create a “Native App” (public application, PKCE) on https://mangabaka.org; without an ID, users can still sign in with a personal access token. In the release workflow, the IDs come from the repository variables of the same names.

## Translations

The English sentence is the key: write `t('Delete')` in the code and add `'Delete': 'Supprimer'` to `shared/fr.ts`. The type check refuses a key that is missing from that file. Use `tn()` for plurals, `{name}` for parameters, and a `|context` suffix when one English word needs two translations.

## Updating the sources

Sources do not update by themselves as they do on Android: change `parsersVersion` in `engine/gradle.properties`, then run `npm run engine`.
