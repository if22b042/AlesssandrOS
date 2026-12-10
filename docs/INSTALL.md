# Installing AlessandrOS (Windows)

## Build the installer
```
npm run dist        # dist/AlessandrOS-Setup-<version>.exe (NSIS, per-user)
npm run dist:dir    # dist/win-unpacked/AlessandrOS.exe, quick test without installing
```
The version comes from `package.json`.

## Install
Run `AlessandrOS-Setup-<version>.exe`. It installs per user (no administrator rights, no folder choice) into
`%LOCALAPPDATA%\Programs\AlessandrOS`, adds a Start menu entry and starts the app. The app registers itself for
autostart on first run (packaged builds only).

The installer is **not code-signed**, so Windows SmartScreen shows "Windows protected your PC". Click
"More info", then "Run anyway". This is expected for a personal build.

## Update
Build a new installer and run it over the old install. Settings and data are kept because they live outside the
install folder. Close the running app first (tray icon, Quit) if the installer reports it is in use.

## Uninstall
Windows Settings, Apps, AlessandrOS, Uninstall. This removes the program only. The data folder is not deleted.

## Where data lives
`AlessandrOS-data` in your Windows Documents folder: notes, calendar, settings, uni files and everything made
from them, Tito logs, and a git history of the text files. It is created on first start. Delete it yourself if
you want a clean slate. Backups go next to it, in `AlessandrOS-backups`.

## Move to another PC
1. On the old PC, quit the app (tray icon, Quit), then copy the whole `AlessandrOS-data` folder, including the
   hidden `.git` folder (that is the version history).
2. On the new PC, install [Git](https://git-scm.com) and [Node.js 22](https://nodejs.org).
3. Put the folder in Documents.
4. Clone the repository, then run in it:
   ```
   powershell -ExecutionPolicy Bypass -File .\setup.ps1
   ```

Once per PC, because these are deliberately not in the data folder:
- Moodle and mail passwords: enter them again in Settings (Windows encrypts them for one user on one PC).
- Watch key and phone pairing: create them again if you use them.
- Claude Code: install it and sign in. Past Claude chats stay in `~/.claude` on the old PC.
- Projects and manually added games point to folders on that PC: fix the paths if they differ.

This is a one-way move. If you work on both PCs, copying the folder back replaces what the other one has.

## Move the data folder
If Documents is synced by OneDrive, keep the data folder elsewhere this way.

Set the environment variable `AOS_DATA_DIR` to the new folder (Windows: "Edit environment variables for your
account"), move the existing folder's contents there, then restart the app. For a one-off run:
```
set AOS_DATA_DIR=D:\somewhere\aos-data
dist\win-unpacked\AlessandrOS.exe
```
