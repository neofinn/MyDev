import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** The build this server runs. Public and cheap: open apps poll it to reload after an update. */
export function GET() {
  return NextResponse.json({ build: process.env.RD_BUILD_STAMP ?? null }, { headers: { "cache-control": "no-store" } });
}
