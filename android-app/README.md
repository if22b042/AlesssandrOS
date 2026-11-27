# AlessandrOS for Android

The phone companion of the PC app (FR-AND-01..04, FR-TIT-12). It shows your day, takes captures, thoughts and workouts,
sets your morning alarm from the plan and sends phone screen time to the PC. It talks to the PC over your home Wi-Fi or
Tailscale, never through a cloud.

**Status: written, not built.** The machine this was written on has no Android SDK and only Java 8, so the Gradle project
has never been compiled and the Kotlin plugins have never run. The TypeScript part is built and tested here.

## What you need on your own computer

| Need | Version |
| :-- | :-- |
| Node.js | 22 or newer (the Capacitor 8 CLI needs it) |
| Android Studio | current stable (Otter or newer) |
| JDK | 21 (the one bundled with Android Studio, "JBR 21", is right; Capacitor 8 builds with Java 21) |
| Android SDK | Platform 36 and Build-Tools, installed from Android Studio (SDK Manager) |
| Phone | Android 8.0 (API 26) or newer, USB debugging on |

## Build and run

From `android-app/`:

1. `npm install`
2. `npm test` (31 tests; no phone needed)
3. `npm run sync` builds the web part into `dist/` and copies it into `android/` (`npm run build` then `npx cap sync android`).
4. `npx cap open android` opens the project in Android Studio. Let Gradle sync finish (it downloads Gradle 8.14.3, the Android
   Gradle Plugin 8.13, Kotlin 2.1.21 and WorkManager 2.10.2). If Android Studio asks for the Gradle JDK, pick 21.
5. Plug in the phone, choose it in the device list and press Run. Or from a terminal with `JAVA_HOME` set to JDK 21 and
   `ANDROID_HOME` set: `cd android && ./gradlew assembleDebug`, then install `app/build/outputs/apk/debug/app-debug.apk`.

After you change TypeScript, run `npm run sync` again and re-run from Android Studio. `npx cap sync` rewrites
`capacitor.build.gradle`, `capacitor.settings.gradle` and `app/src/main/assets/`; the Kotlin files under
`android/app/src/main/java/app/alessandros/phone/`, `AndroidManifest.xml` and the two `build.gradle` files are yours and are not touched.

## Pair the phone

1. On the PC: Settings, Phone, switch on "Allow my phone to sync". The PC shows its addresses (for example `http://192.168.1.20:47831`).
2. Press "Show pairing code". The 6-digit code is valid for 5 minutes and works once.
3. On the phone: Pair tab. Enter the address (digits only is fine: `192.168.1.20`), the code and a name for the phone.
4. The PC gives the phone a long random token. The PC stores only its hash; "Revoke" in the PC Settings ends the pairing.

The phone only accepts private addresses (10.x, 172.16 to 172.31, 192.168.x), Tailscale addresses (100.64 to 100.127) and
`*.ts.net` names, so the token can never be sent to a public host. The PC side listens only on those addresses too.

**Away from home:** the traffic is plain HTTP protected by the token. On your home network that is acceptable; elsewhere use
Tailscale on both devices (it encrypts everything) and pair with the PC's Tailscale address.

## Screens

- **Today:** next block, today and tomorrow, the suggested alarm and its switch.
- **Capture:** one line, interpreted like the PC command bar. Lines that need the PC itself (open a screen, search, start a game) are refused. Uncertain lines ask you to confirm first.
- **Thoughts:** up to three a day, plus the last two weeks.
- **Workout:** minimal lifting (sets of exercise, reps, kg) and running (distance and time).
- **Pair:** pairing, the alarm and screen-time switches, unpair.

Anything typed while the PC is off waits on the phone (up to 200 items) and is sent on the next sync. Each item carries an id,
so a lost answer never saves it twice.

## Sync

- When the app opens or comes back to the front.
- Every 30 minutes by WorkManager, only on an unmetered network (Wi-Fi). The background run fetches the plan, updates the
  alarm (in the "In this app" mode) and uploads screen time. It does not send the offline queue: that waits for the app to open.

## Permissions, and why

| Permission | Why | When it is asked |
| :-- | :-- | :-- |
| `INTERNET`, `ACCESS_NETWORK_STATE` | Reach the PC and sync only on Wi-Fi. | Install time |
| `android:usesCleartextTraffic` | The PC answers over plain HTTP on the LAN (token protected). Only private addresses are ever contacted. | Install time |
| `POST_NOTIFICATIONS` | The ring notification of the morning alarm. | The first time you switch the alarm on (Android 13+) |
| `USE_FULL_SCREEN_INTENT` | Shows the alarm over the lock screen. | Install time |
| `com.android.alarm.permission.SET_ALARM` | "In the clock app" mode (`AlarmClock.ACTION_SET_ALARM`, no UI). | Install time |
| `RECEIVE_BOOT_COMPLETED` | Puts the pending alarm back after a reboot. | Install time |
| `PACKAGE_USAGE_STATS` (Usage access) | Minutes per app per day. You grant it in Android Settings, Usage access; the Pair tab opens that page and explains it. | Only when you switch screen time on |

Nothing is set or sent until you switch it on: the alarm switch ("Set my alarm from the plan") and the screen-time switch
both start off. Screen time sends package names and minutes only, no titles and no content; the PC stores it privately under `tito/phone/`.
The pairing token sits in app-private storage (`allowBackup` is off).

## The native plugins (Kotlin)

- `AosAlarm`: `set({ time, label, mode })` and `cancel()`. Default mode uses `AlarmManager.setAlarmClock` with one fixed
  PendingIntent, so a new suggestion replaces the old alarm; `AlarmReceiver` rings it with an alarm-sound notification.
  `clock-app` mode uses `ACTION_SET_ALARM` with `EXTRA_SKIP_UI`; the clock app keeps every alarm it is given, so prefer the default.
- `AosUsage`: `hasAccess()`, `openSettings()`, `daily({ date })` over `UsageStatsManager`. Android keeps detailed usage only
  for a few days, which is why the app uploads each day while it is current.
- `AosSync`: `configure(...)` stores the pairing for the background worker and schedules or cancels it.

## Tests

`npm test` runs Vitest on the TypeScript logic: address rules, the API client, the offline queue, the sync run (alarm only when
enabled, usage only when enabled and granted), paged changes and the workout form. The Kotlin code and the Gradle build have
no tests and have not been run.

## Known gaps

- The launcher icon and splash screen are Capacitor's defaults. Replace them in `android/app/src/main/res`.
- The font is the system font (Mona Sans is not bundled on the phone).
- Changes the PC deletes (moved to `_trash`) are not removed from the phone; only thoughts are kept locally.
