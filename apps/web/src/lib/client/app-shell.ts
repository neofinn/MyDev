/** Helpers for when the web app runs inside the RelayDock phone app (its WebView adds "RelayDockApp" to the UA). */
export function inPhoneApp(): boolean {
  return typeof navigator !== "undefined" && /\bRelayDockApp\b/.test(navigator.userAgent);
}

/** The phone app's own start screen (Sign up / Sign in / another server). */
export function phoneAppStartUrl(): string {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return `${ios ? "capacitor://localhost" : "https://localhost"}/index.html?switch=1`;
}

export type AppHandoff = { mode: "login" | "setup"; email: string; password: string };

/**
 * Reads (and removes) the sign-in details the phone app passes in the URL fragment (#rd=…) after Sign in or after
 * setting up a server. A fragment is never sent to the server; the details only travel in the sign-in request.
 */
export function takeAppHandoff(): AppHandoff | null {
  if (typeof window === "undefined" || !window.location.hash.startsWith("#rd=")) return null;
  const raw = window.location.hash.slice(4);
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  try {
    const v = JSON.parse(decodeURIComponent(raw)) as { m?: unknown; e?: unknown; p?: unknown };
    if (typeof v.e !== "string" || typeof v.p !== "string" || !v.e || !v.p) return null;
    return { mode: v.m === "setup" ? "setup" : "login", email: v.e.slice(0, 320), password: v.p.slice(0, 200) };
  } catch {
    return null;
  }
}
