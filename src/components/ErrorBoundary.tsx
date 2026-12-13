import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return <main className="grid min-h-screen place-items-center bg-zinc-50 p-5 text-zinc-900">
      <section role="alert" className="w-full max-w-md space-y-4 rounded-3xl border border-zinc-200 bg-white p-7 shadow-sm">
        <h1 className="text-2xl font-semibold">Die Seite konnte nicht angezeigt werden</h1>
        <p className="text-zinc-600">Lade die Seite neu, um CalenderCoord erneut zu öffnen.</p>
        <button className="rounded-xl bg-zinc-900 px-4 py-2 font-semibold text-white hover:bg-zinc-800" onClick={() => window.location.reload()}>
          Seite neu laden
        </button>
        <details className="text-sm text-zinc-500">
          <summary className="cursor-pointer">Technische Details</summary>
          <p className="mt-2 wrap-anywhere">{error.message}</p>
        </details>
      </section>
    </main>;
  }
}
