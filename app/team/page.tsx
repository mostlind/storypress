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
    <div className="flex min-h-screen flex-col bg-[#fdfaf6] text-stone-800">
      <header className="border-b border-stone-200/70">
        <nav className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2">
            <Bookmark />
            <span className="text-xl font-semibold tracking-tight text-stone-900">
              Fablebound
            </span>
          </Link>
          <Link
            href="/create"
            className="rounded-full bg-brand-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-700"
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
          <h1 className="mt-4 text-4xl font-semibold tracking-tight text-stone-900">
            The people behind Fablebound
          </h1>
        </div>

        <ul className="mt-14 flex flex-wrap justify-center gap-6">
          {TEAM.map(({ name, role }) => (
            <li
              key={name}
              className="w-full max-w-xs rounded-3xl border border-stone-200 bg-white p-8 text-center shadow-sm"
            >
              <h2 className="text-lg font-semibold text-stone-900">{name}</h2>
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

function Bookmark() {
  return (
    <span
      aria-hidden
      className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white"
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
        <path d="M6 2.5h9a3 3 0 0 1 3 3v15.2a.8.8 0 0 1-1.25.66L12 18.1l-4.75 3.26A.8.8 0 0 1 6 20.7V2.5Z" />
      </svg>
    </span>
  );
}
