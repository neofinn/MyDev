import type { Metadata, Viewport } from "next";
import "./styles.css";
import { ServiceWorker } from "@/components/service-worker";

export const metadata: Metadata = {
  title: "Workbench — AI coding workspace",
  description: "A private workspace for AI-assisted software projects.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "black-translucent", title: "Workbench" },
  icons: { apple: "/icon.svg", icon: "/icon.svg" },
};
export const viewport: Viewport = { themeColor: "#0b0e12", width: "device-width", initialScale: 1, maximumScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}<ServiceWorker /></body></html>;
}
