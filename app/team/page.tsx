import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Team",
  description: "The people behind Fablebound.",
  alternates: { canonical: "/team" },
};

const TEAM = [
  {
    name: "Matthew Ostlind",
    role: "Founder & Developer",
  },
];

export default function TeamPage() {
  return (
    <div className="flex min-h-screen flex-col bg-cream text-ink">
      <header className="border-b border-stone-200/70">
        <nav className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center">
            <Image
              src="/fablebound-wordmark-lowercase.png"
              alt="Fablebound"
              width={167}
              height={36}
              priority
              className="h-9 w-auto"
            />
          </Link>
          <Link
            href="/create"
            className="rounded-full bg-cta px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-cta-hover"
          >
            Start a book
          </Link>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-24">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-xs font-medium uppercase tracking-[0.2em] text-brand-600">
            Team
          </p>
          <h1 className="mt-4 text-4xl font-semibold tracking-tight text-ink">
            The people behind Fablebound
          </h1>
        </div>

        <ul className="mt-14 flex flex-wrap justify-center gap-6">
          {TEAM.map(({ name, role }) => (
            <li
              key={name}
              className="w-full max-w-xs rounded-3xl border border-stone-200 bg-paper p-8 text-center shadow-sm"
            >
              <h2 className="text-lg font-semibold text-ink">{name}</h2>
              <p className="mt-1 text-sm text-stone-600">{role}</p>
            </li>
          ))}
        </ul>
      </main>

      <footer className="border-t border-stone-200/70">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-10">
          <Link
            href="/"
            className="text-sm text-stone-500 hover:text-stone-800"
          >
            ← Back home
          </Link>
          <p className="text-sm text-stone-400">
            © {new Date().getFullYear()} Fablebound
          </p>
        </div>
      </footer>
    </div>
  );
}
