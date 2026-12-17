"use client";
import Link from "next/link";
import { MenuButton } from "./Drawer";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";

export function cx(...c: Array<string | false | null | undefined>) {
  return c.filter(Boolean).join(" ");
}

export function Button({ variant = "primary", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" | "subtle" }) {
  const styles = {
    primary: "bg-sky-500 text-white active:bg-sky-600 disabled:bg-sky-500/40",
    subtle: "bg-white/10 text-zinc-100 active:bg-white/15 disabled:opacity-40",
    ghost: "text-sky-400 active:bg-white/5 disabled:opacity-40",
    danger: "bg-red-500/90 text-white active:bg-red-600 disabled:opacity-40",
  }[variant];
  return <button {...p} className={cx("inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-medium transition-colors", styles, className)} />;
}

export function Input(p: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...p}
      className={cx(
        "min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-3 text-[16px] text-zinc-100 placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none",
        p.className,
      )}
    />
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-[13px] font-medium text-zinc-400">{label}</span>
      {children}
      {hint && <span className="block text-[12px] text-zinc-500">{hint}</span>}
    </label>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-2xl border border-white/10 bg-zinc-900/70 p-4", className)}>{children}</div>;
}

export function Badge({ tone = "zinc", children }: { tone?: "zinc" | "green" | "amber" | "red" | "sky"; children: ReactNode }) {
  const t = {
    zinc: "bg-white/10 text-zinc-300",
    green: "bg-emerald-500/15 text-emerald-300",
    amber: "bg-amber-500/15 text-amber-300",
    red: "bg-red-500/15 text-red-300",
    sky: "bg-sky-500/15 text-sky-300",
  }[tone];
  return <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium", t)}>{children}</span>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p className="rounded-lg bg-red-500/10 px-3 py-2 text-[13px] text-red-300">{children}</p>;
}

export function Header({ title, back, right }: { title: ReactNode; back?: string; right?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 border-b border-white/5 bg-zinc-950/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
      <div className="flex h-12 items-center gap-2 px-3">
        {back ? (
          <Link href={back} className="-ml-1 flex h-10 w-10 items-center justify-center rounded-full text-sky-400 active:bg-white/5" aria-label="Back">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M15 18l-6-6 6-6" /></svg>
          </Link>
        ) : (
          <MenuButton />
        )}
        <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold">{title}</h1>
        {right}
      </div>
    </header>
  );
}

export function Page({ children }: { children: ReactNode }) {
  return <main className="mx-auto w-full max-w-2xl pb-[calc(env(safe-area-inset-bottom)+24px)]">{children}</main>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-6 py-16 text-center">
      <p className="text-[17px] font-semibold text-zinc-200">{title}</p>
      {children && <div className="mt-2 text-[14px] text-zinc-500">{children}</div>}
    </div>
  );
}
