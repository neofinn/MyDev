import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The app is a native shell that opens your RelayDock server, so it is always up to date with the server
 * (no app-store update needed for new features). Build for another server with:
 *   RELAYDOCK_URL=https://your.domain npx cap sync
 */
const url = process.env.RELAYDOCK_URL ?? "https://mydev.kokalscm.tech";

const config: CapacitorConfig = {
  appId: process.env.RELAYDOCK_APP_ID ?? "tech.kokalscm.relaydock",
  appName: "RelayDock",
  webDir: "www",
  server: {
    url,
    cleartext: false,
    // Sign-in pages (GitHub, MCP servers such as Notion or Linear) must open inside the app so they return to the
    // signed-in session.
    allowNavigation: ["*"],
    errorPath: "offline.html",
  },
  backgroundColor: "#09090b",
  android: { allowMixedContent: false },
  ios: { contentInset: "always", scrollEnabled: true, limitsNavigationsToAppBoundDomains: false },
  plugins: {
    SplashScreen: { launchShowDuration: 600, backgroundColor: "#09090b", showSpinner: false },
    StatusBar: { style: "DARK", backgroundColor: "#09090b", overlaysWebView: false },
  },
};

export default config;
