import { useEffect, useState } from 'react';
import { subscribeAgentFeed } from '../lib/firestoreApi';
import type { AgentFeedDoc } from '../lib/types';

const validToken = /^[A-Za-z0-9_-]{32,64}$/;
const updatedFormatter = new Intl.DateTimeFormat('de-DE', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Berlin',
});

export function AgentFeedPage({ token }: { token: string }) {
  const [feed, setFeed] = useState<AgentFeedDoc | null>();
  const [copyStatus, setCopyStatus] = useState('');
  const valid = validToken.test(token);

  useEffect(() => {
    if (!valid) return;
    return subscribeAgentFeed(token, setFeed, () => setFeed(null));
  }, [token, valid]);

  async function copyJson(json: string) {
    try {
      await navigator.clipboard.writeText(json);
      setCopyStatus('JSON kopiert.');
    } catch {
      setCopyStatus('JSON konnte nicht kopiert werden.');
    }
  }

  return <main className="min-h-screen bg-zinc-50 px-4 py-8 text-zinc-900">
    <section className="mx-auto max-w-4xl space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-8">
      <h1 className="text-2xl font-semibold">Calendar-Coord · Privater Agent-Feed</h1>
      {!valid || feed === null ? <p role="status">Agent-Link ungültig oder deaktiviert</p>
        : !feed ? <p role="status">Agent-Feed wird geladen …</p>
        : <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-zinc-600">Aktualisiert am{' '}
              <time dateTime={feed.updatedAt.toDate().toISOString()}>{updatedFormatter.format(feed.updatedAt.toDate())}</time>
              {' '}· Berliner Zeit
            </p>
            <button type="button" className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
              onClick={() => void copyJson(feed.json)}>JSON kopieren</button>
          </div>
          {copyStatus && <p role="status" className="text-sm text-zinc-700">{copyStatus}</p>}
          <pre className="whitespace-pre-wrap wrap-anywhere rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-sm leading-relaxed">{feed.text}</pre>
          <script id="calendar-coord-agent-feed-json" type="application/json"
            dangerouslySetInnerHTML={{ __html: feed.json.replace(/</g, '\\u003c') }} />
        </>}
    </section>
  </main>;
}
