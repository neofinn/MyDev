import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import Credentials from "next-auth/providers/credentials";
import { db } from "@/lib/db";
import { timingSafeEqual } from "node:crypto";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Credentials({
      id: "workspace-key",
      name: "Workspace access key",
      credentials: { accessKey: { label: "Access key", type: "password" } },
      async authorize(credentials) {
        const configured = process.env.WORKSPACE_ACCESS_KEY;
        const submitted = typeof credentials?.accessKey === "string" ? credentials.accessKey : "";
        if (!configured || !submitted) return null;
        const expected = Buffer.from(configured);
        const received = Buffer.from(submitted);
        if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
        return { id: "workspace-owner", name: "Workspace owner" };
      },
    }),
    ...(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET ? [GitHub] : []),
  ],
  session: { strategy: "jwt" },
  events: {
    async signIn({ user }) {
      if (user.id) await db.query("INSERT INTO users(id) VALUES($1) ON CONFLICT(id) DO NOTHING", [String(user.id)]);
    },
  },
  callbacks: {
    async jwt({ token, profile }) {
      if (profile && "id" in profile) token.uid = String(profile.id);
      return token;
    },
    async session({ session, token }) {
      if (session.user) session.user.id = String(token.uid ?? token.sub ?? "");
      return session;
    },
  },
});
