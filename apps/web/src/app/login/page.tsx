"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { api } from "@/lib/client/api";
import { Button, ErrorText, Field, Input } from "@/components/ui";

function Login() {
  const router = useRouter();
  const invite = useSearchParams().get("invite");
  const [inviteValid, setInviteValid] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"login" | "setup" | null>(null);
  const [allowSignup, setAllowSignup] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ user: unknown; needsSetup: boolean; allowSignup: boolean; inviteValid: boolean | null }>(
      `/api/auth/state${invite ? `?invite=${encodeURIComponent(invite)}` : ""}`,
    ).then((s) => {
      if (s.user) router.replace("/");
      setAllowSignup(s.allowSignup);
      setInviteValid(s.inviteValid);
      setMode(s.needsSetup || s.inviteValid ? "setup" : "login");
    });
  }, [router, invite]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api(mode === "setup" ? "/api/auth/setup" : "/api/auth/login", { body: { email, password, ...(mode === "setup" && inviteValid && invite ? { invite } : {}) } });
      router.replace("/");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!mode) return null;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 pt-[env(safe-area-inset-top)]">
      <div className="mb-8 text-center">
        <img src="/icons/icon-192.png" alt="" className="mx-auto mb-4 h-16 w-16 rounded-2xl" />
        <h1 className="text-2xl font-semibold">RelayDock</h1>
        <p className="mt-1 text-[14px] text-zinc-500">{mode === "setup" ? (inviteValid ? "You're invited: create your account" : "Create the owner account") : "Sign in to your workspace"}</p>
      </div>
      {invite && inviteValid === false && (
        <p className="mb-4 rounded-xl bg-amber-500/10 p-3 text-[13px] text-amber-200">This invite link is used up or has expired. Ask for a new one, or sign in if you already have an account.</p>
      )}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" hint={mode === "setup" ? "At least 10 characters" : undefined}>
          <Input
            type="password"
            autoComplete={mode === "setup" ? "new-password" : "current-password"}
            required
            minLength={mode === "setup" ? 10 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <ErrorText>{err}</ErrorText>
        <Button type="submit" className="w-full" disabled={busy}>
          {busy ? "…" : mode === "setup" ? "Create account" : "Sign in"}
        </Button>
        {mode === "login" && allowSignup && (
          <Button type="button" variant="ghost" className="w-full" onClick={() => setMode("setup")}>Create an account</Button>
        )}
      </form>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}
