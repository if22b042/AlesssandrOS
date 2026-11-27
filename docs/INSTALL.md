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
`A:\Documents\AlessandrOS-data` (markdown files, a git history of them, backups, Tito logs). It is created on
first start. Delete it yourself if you want a clean slate.

## Move the data folder
Set the environment variable `AOS_DATA_DIR` to the new folder (Windows: "Edit environment variables for your
account"), move the existing folder's contents there, then restart the app. For a one-off run:
```
set AOS_DATA_DIR=D:\somewhere\aos-data
dist\win-unpacked\AlessandrOS.exe
```
