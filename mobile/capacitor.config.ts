import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The app starts on its own screens (www/): Sign up sets up a server on the user's VPS over SSH, Sign in opens one
 * that's already running. After that it opens the server directly, so it's always as new as the server (no
 * app-store update needed for new features). The server offered on Sign in: RELAYDOCK_URL (see scripts/prepare-www.mjs).
 */
const config: CapacitorConfig = {
  appId: process.env.RELAYDOCK_APP_ID ?? "tech.kokalscm.relaydock",
  appName: process.env.RELAYDOCK_APP_NAME ?? "RelayDock",
  webDir: "www",
  // Lets the server's pages know they're inside the app (Settings then offers "Switch server").
  appendUserAgent: "RelayDockApp",
  server: {
    // Servers and sign-in pages (GitHub, MCP servers such as Notion or Linear) open inside the app so they return
    // to the signed-in session.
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
