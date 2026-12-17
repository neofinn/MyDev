"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { inPhoneApp, phoneAppStartUrl } from "@/lib/client/app-shell";

/** Inside the phone app only: back to its start screen to sign in to another server or set one up. */
export function SwitchServer() {
  const [show, setShow] = useState(false);
  useEffect(() => setShow(inPhoneApp()), []);
  if (!show) return null;
  return (
    <Button variant="subtle" className="w-full" onClick={() => window.location.assign(phoneAppStartUrl())}>
      Switch server
    </Button>
  );
}
