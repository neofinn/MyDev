import { NextResponse } from "next/server";
import { route, type Ctx } from "@/lib/server/http";
import { removeMember, requireOwner } from "@/lib/server/members";

/** Remove a person: their environments are destroyed and their account and data deleted. */
export const DELETE = route(async (req: Request, ctx: Ctx) => {
  const owner = await requireOwner(req);
  const { id } = await ctx.params;
  return NextResponse.json({ ok: true, ...(await removeMember(owner.id, id)) });
});
