"use client";
import { useEffect } from "react";

/** Registers the service worker, and reloads the app when the server has been updated to a newer build. */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((e) => console.warn("SW registration failed", e));

    // An iPhone home-screen app is often resumed from memory with the old build still loaded: check when it comes back.
    let last = 0;
    const check = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 30_000) return;
      last = Date.now();
      try {
        const r = await fetch("/api/version", { cache: "no-store" });
        const { build } = (await r.json()) as { build: string | null };
        if (!build || !process.env.RD_BUILD_STAMP || build === process.env.RD_BUILD_STAMP) return;
        // Reload once per server build, so a mismatch that a reload can't fix never loops.
        if (sessionStorage.getItem("rd-reloaded-for") === build) return;
        sessionStorage.setItem("rd-reloaded-for", build);
        window.location.reload();
      } catch {
        // Offline or restarting: try again next time.
      }
    };
    void check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);
  return null;
}
