# Win-win lab

Find agreements where both sides really come out ahead, even in hard situations.
An outcome map, a seven-point truth test, an eight-step ladder for hard times, a structured
**Win-Win Format**, an instant offline coach, a talk script and ready-made AI prompts.

- **Website:** `web/` (static page + optional Python AI coach for Vercel)
- **Android app:** `android/` (offline, no permissions, no tracking; made for F-Droid)

Copyright © 2026 Harry (BoozeLee). Free software under the
[GNU Affero General Public License v3.0 or later](LICENSE). Bundled fonts (Literata, Inter)
are under the SIL Open Font License 1.1 (`android/fonts-src/OFL.txt`).

If you publish a modified version, please give it a different name and icon so people
don't confuse it with this project.

## Layout

```
web/index.html                 the whole page (edit this one)
web/api/coach.py               optional AI coach (Vercel Python function)
web/manifest.webmanifest, sw.js, *.png   installable web app
android/                       Android Studio / Gradle project
android/app/src/main/assets/   generated offline copy of the page; do not edit by hand
scripts/build_android_assets.py   web/index.html -> Android assets
fastlane/metadata/android/     store texts, icon and screenshots (F-Droid, IzzyOnDroid)
fdroid/                        draft recipe for the F-Droid merge request
.github/workflows/             builds the APK on every version tag
```

## Changing the page

1. Edit `web/index.html`.
2. Run `python3 scripts/build_android_assets.py`.
3. Commit both. CI refuses a release if the Android copy is out of date.

## Building the Android app

Needs JDK 17 and the Android SDK (Android Studio installs both).

```
cd android
./gradlew assembleDebug        # test build: app/build/outputs/apk/debug/
```

## Releasing a new version

1. In `android/app/build.gradle.kts`, raise `versionCode` by 1 and set `versionName`.
2. Add `fastlane/metadata/android/en-US/changelogs/<versionCode>.txt`.
3. Commit, then tag and push: `git tag v1.0.1 && git push --tags`.
4. GitHub Actions builds the APK and attaches it to the release.

### One-time: your signing key

The key proves future updates come from you. **Keep a backup: if you lose it, users must
uninstall to update.**

```
keytool -genkeypair -v -keystore winwinlab-release.jks -alias winwinlab \
        -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 winwinlab-release.jks > key.txt
```

In GitHub: Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
|---|---|
| `KEYSTORE_BASE64` | contents of `key.txt` |
| `KEYSTORE_PASSWORD` | the keystore password |
| `KEY_ALIAS` | `winwinlab` |
| `KEY_PASSWORD` | the key password |

Then delete `key.txt`. Never commit the `.jks` file (it is in `.gitignore`).

## Getting it to users

- **Obtainium:** works as soon as a release has an APK. Users add the GitHub repo URL.
- **IzzyOnDroid:** open an app request at codeberg.org/IzzyOnDroid/repodata once the first signed release is out.
- **F-Droid:** fork gitlab.com/fdroid/fdroiddata, copy `fdroid/io.github.boozelee.winwinlab.yml`
  to `metadata/`, and open a merge request. F-Droid builds and signs the app itself.

## Website (Vercel)

Import the repo in Vercel with **Root Directory** set to `web`. The site works without
any keys. To turn on the AI coach, add one or more environment variables and redeploy:
`GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` (tried in that order).
