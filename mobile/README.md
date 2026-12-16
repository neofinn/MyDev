# RelayDock phone apps (Android + iOS)

A native shell (Capacitor 9) around your RelayDock server: it opens `https://mydev.kokalscm.tech` full screen with the
RelayDock icon and splash screen. New RelayDock features show up without an app update, because the app loads them from the server.

## Get the apps without a computer
GitHub → Actions → **Phone apps** → *Run workflow* (you can type another server address). When it finishes, download:
- `relaydock-android` → `app-debug.apk`. Open it on an Android phone to install (allow "install unknown apps" once).
- `relaydock-ios-simulator` → proof that the iOS app compiles. Installing on an iPhone needs an Apple Developer account (below).

## Build locally
Needs Node 24. Android also needs JDK 21 and the Android SDK; iOS needs a Mac with Xcode.

```bash
cd mobile && npm ci
RELAYDOCK_URL=https://mydev.kokalscm.tech npx cap sync
npm run android:debug          # → android/app/build/outputs/apk/debug/app-debug.apk
npm run ios:open               # opens Xcode: pick your team, then Run on your iPhone
```

## Store releases
- **Google Play**: create a keystore (`keytool -genkeypair -v -keystore release.jks -alias relaydock -keyalg RSA -keysize 2048 -validity 10000`)
  and add GitHub secrets `ANDROID_KEYSTORE_BASE64` (`base64 -w0 release.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
  `ANDROID_KEY_PASSWORD`. The workflow then also produces a signed `.apk` and the `.aab` for the Play Console. Never commit the keystore.
- **App Store / TestFlight**: needs an Apple Developer account ($99/year). Open `ios/App/App.xcodeproj` in Xcode, set your team,
  and use Product → Archive, or add signing to the workflow with fastlane.

## Change the icon, name or server
- Icon/splash: replace the files in `assets/`, then `npx capacitor-assets generate --android --ios`.
- Name and app id: `capacitor.config.ts` (`RELAYDOCK_APP_ID`), then `npx cap sync`.
- Server: `RELAYDOCK_URL=https://… npx cap sync`, or the *server_url* input of the workflow.
