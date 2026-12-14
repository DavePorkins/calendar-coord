import { useEffect, useState } from 'react';
import { CalendarDays, LoaderCircle } from 'lucide-react';
import { AgentFeedPage } from './components/AgentFeedPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GuestLinkPage } from './components/GuestLinkPage';
import { HostDashboard } from './components/HostDashboard';
import { useAuth } from './hooks/useAuth';
import { isFirebaseConfigured } from './lib/firebase';

class CalendarErrorBoundary extends ErrorBoundary {
  render() {
    if (!this.state.error) return this.props.children;
    return <main className="grid min-h-screen place-items-center bg-zinc-50 p-5 text-zinc-900">
      <section role="alert" className="w-full max-w-md space-y-4 rounded-3xl border border-zinc-200 bg-white p-7 shadow-sm">
        <h1 className="text-2xl font-semibold">Die Seite konnte nicht angezeigt werden</h1>
        <p className="text-zinc-600">Lade die Seite neu, um Calendar-Coord erneut zu öffnen.</p>
        <button className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800" onClick={() => window.location.reload()}>
          Seite neu laden
        </button>
        <details className="text-sm text-zinc-500">
          <summary className="cursor-pointer">Technische Details</summary>
          <p className="mt-2 wrap-anywhere">{this.state.error.message}</p>
        </details>
      </section>
    </main>;
  }
}

function SetupGuide() {
  return <main className="grid min-h-screen place-items-center bg-zinc-50 p-5 text-zinc-900">
    <section className="w-full max-w-xl space-y-4 rounded-3xl border border-zinc-200 bg-white p-7 shadow-sm">
      <h1 className="text-2xl font-semibold">Calendar-Coord einrichten</h1>
      <ol className="list-decimal space-y-2 pl-5 text-zinc-600">
        <li>Lege ein Firebase-Projekt mit einer Web-App an.</li>
        <li>Aktiviere Firestore und Google als Anmeldemethode.</li>
        <li>Übernimm die Variablen aus <code>.env.example</code> in <code>.env.local</code> und trage die Firebase-Konfiguration ein.</li>
        <li>Veröffentliche die Firestore-Regeln und Indizes für das Projekt und starte Calendar-Coord neu.</li>
      </ol>
    </section>
  </main>;
}

function HostHome() {
  const { user, profile, loading, signInWithGoogle, signOutUser, error, accessDenied } = useAuth();
  const [signingIn, setSigningIn] = useState(false);

  if (loading) return <main className="grid min-h-screen place-items-center bg-zinc-50 p-5 text-zinc-900">
    <p role="status" className="flex items-center gap-3 text-zinc-600"><LoaderCircle className="size-5 animate-spin" aria-hidden="true" /> Sitzung wird geprüft …</p>
  </main>;

  if (user && profile) return <HostDashboard key={profile.uid} profile={profile} onSignOut={signOutUser} />;

  return <main className="grid min-h-screen place-items-center bg-zinc-50 p-5 text-zinc-900">
    <section className="w-full max-w-sm space-y-4 rounded-3xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <CalendarDays className="size-10 shrink-0 rounded-xl bg-emerald-100 p-2 text-emerald-700" aria-hidden="true" />
          <h1 className="text-2xl font-semibold tracking-tight">Calendar-Coord</h1>
        </div>
        <span className="shrink-0 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600">Made with AI</span>
      </div>
      {user ? <>
        <p role="alert" className="text-rose-700">Dein Profil konnte nicht geladen werden.</p>
        <button className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium hover:bg-zinc-50" onClick={() => window.location.reload()}>Erneut versuchen</button>
        <button className="ml-2 rounded-xl px-4 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100" onClick={() => void signOutUser()}>Abmelden</button>
      </> : <>
        <button className="w-full rounded-xl bg-emerald-700 px-5 py-3 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50" disabled={signingIn}
          onClick={async () => {
            setSigningIn(true);
            try { await signInWithGoogle(); } finally { setSigningIn(false); }
          }}>
          {signingIn ? 'Anmeldung läuft …' : 'Mit Google anmelden'}
        </button>
        {(accessDenied || error) && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
          {accessDenied ? 'Kein Zugriff – dieser Kalender ist privat und nur für das hinterlegte Konto freigeschaltet.' : 'Die Anmeldung ist fehlgeschlagen. Bitte versuche es erneut.'}
        </p>}
      </>}
    </section>
  </main>;
}

function Routes() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(() => {
    const sync = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  if (!isFirebaseConfigured) return <SetupGuide />;
  const guest = pathname.match(/^\/s\/([^/]+)\/?$/);
  if (guest) return <GuestLinkPage key={guest[1]} linkId={guest[1]} />;
  const agent = pathname.match(/^\/agent\/([^/]+)\/?$/);
  if (agent) return <AgentFeedPage key={agent[1]} token={agent[1]} />;
  return <HostHome />;
}

export default function App() {
  return <CalendarErrorBoundary><Routes /></CalendarErrorBoundary>;
}
