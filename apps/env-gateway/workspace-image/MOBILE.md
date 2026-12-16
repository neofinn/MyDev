# Building phone apps in this environment

This image has Node 24, JDK 21, the Android SDK (platforms 36/37, build-tools) and the Capacitor and Expo (eas) CLIs.

## Android (builds right here)
- Capacitor (web app → native): `npm i @capacitor/core @capacitor/android && npm i -D @capacitor/cli`,
  `npx cap init "<App name>" <com.example.app> --web-dir dist`, build the web app, `npx cap add android`,
  `npx cap sync android`, then `cd android && ./gradlew assembleDebug`.
  The APK is at `android/app/build/outputs/apk/debug/app-debug.apk`.
- Expo / React Native: `npx create-expo-app@latest`, then `npx expo prebuild -p android` and
  `cd android && ./gradlew assembleDebug` (local), or `eas build -p android` (Expo cloud; needs EXPO_TOKEN).
- Release builds need a signing key: `keytool -genkeypair -v -keystore release.jks -alias app -keyalg RSA -keysize 2048 -validity 10000`.
  Never commit the keystore or its passwords.
- Gradle downloads go to /workspace/.gradle (cached between builds).

## iOS (needs a Mac to compile)
Apple only lets iOS apps be compiled on macOS with Xcode, so this Linux environment prepares the project and a Mac compiles it:
- Capacitor: `npx cap add ios && npx cap sync ios` creates `ios/` (Swift Package Manager, no CocoaPods needed).
  Push it to GitHub and build it with a GitHub Actions `macos-latest` job (`xcodebuild -project ios/App/App.xcodeproj -scheme App`),
  or open it in Xcode on a Mac.
- Expo: `eas build -p ios` builds in Expo's cloud (needs an Expo account and an Apple Developer account for device builds).
- Installing on iPhones / the App Store needs an Apple Developer account ($99/year).

## Getting the file to a phone
Serve the APK and open the link on the phone, or upload it as a GitHub release / Actions artifact.
