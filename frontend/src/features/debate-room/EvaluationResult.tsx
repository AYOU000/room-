import { useEffect, useState } from 'react';
import { ResultView } from '../results/ResultView';
import type { SessionResult } from '../results/types';
import { useParams } from 'react-router';
import { useAuthSession, type AuthSession } from '../../lib/auth-session';
import { roomRequest, RoomApiError } from '../../lib/room-api';

type Score = { participantId: string; argumentQuality: number; reasoning: number; relevance: number;
  persuasiveness: number; total: number; feedback: string };
type Claim = { participantId: string; claimParaphrase: string; verdict: 'supported'|'contradicted'|'mixed'|'insufficient_evidence';
  explanation: string; sources: {title:string; url:string; accessedAt:string}[] };
type Metadata = { sessionId: string; rubricVersion: string; assessmentNotice: string; evidenceVerification: 'disabled'|'offline'|'live'|'web'|'unavailable'; claimChecks: Claim[] };
export type Result = Metadata & (
  | { status: 'pending' | 'processing'; modelId: string | null; evaluatedAt: null; failureCode: null; participantResults: [] }
  | { status: 'failed' | 'unavailable'; modelId: string | null; evaluatedAt: string | null; failureCode: string; participantResults: [] }
  | { status: 'completed'; modelId: string; evaluatedAt: string; failureCode: null; participantResults: [Score, Score] }
);
const labels = { argumentQuality: 'Argument quality', reasoning: 'Reasoning', relevance: 'Relevance', persuasiveness: 'Persuasiveness' } as const;
const messages = { pending: 'Evaluation pending.', processing: 'Evaluating the debate…',
  failed: 'Evaluation failed. No scores were recorded.', unavailable: 'Evaluation unavailable. No scores were recorded.' };

export function EvaluationPage() {
  const { sessionId } = useParams();
  const auth = useAuthSession();
  return <div className="mx-auto max-w-5xl space-y-5 py-9 [overflow-wrap:anywhere] sm:py-14">
    <h1 className="page-title">Debate result</h1>
    {auth && sessionId ? <MemberResult key={auth.userId + '/' + sessionId} auth={auth} sessionId={sessionId}/> :
      <p role="status" className="room-notice">Sign in to view your result.</p>}
  </div>;
}
function MemberResult({ auth, sessionId }: { auth: AuthSession; sessionId: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const [history, setHistory] = useState<SessionResult | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loading = false;
    let terminal = false;
    let failures = 0;
    let nextAttemptAt = 0;
    async function refresh() {
      if (loading || terminal || controller.signal.aborted || Date.now() < nextAttemptAt) return;
      loading = true;
      clearTimeout(timer);
      let delay = 5000;
      try {
        const next = await roomRequest<Result>(auth.accessToken, '/sessions/' + encodeURIComponent(sessionId) + '/result', 'GET', undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (next.sessionId !== sessionId) throw new Error();
        terminal = next.status !== 'pending' && next.status !== 'processing';
        if (next.failureCode === 'HISTORICAL_RESULT') {
          const archived = await roomRequest<SessionResult>(auth.accessToken, '/sessions/' + encodeURIComponent(sessionId) +
            '/results?view=frontend','GET',undefined,controller.signal);
          if (controller.signal.aborted) return;
          if (archived.sessionId !== sessionId) throw new Error();
          setHistory(archived);
        }
        setResult(next);
        setError('');
        failures = 0;
      } catch (cause) {
        if (controller.signal.aborted) return;
        terminal = cause instanceof RoomApiError && [401, 403, 404].includes(cause.status);
        setResult(null);
        setError(cause instanceof RoomApiError ? cause.message : 'Unable to load the result. Reconnecting…');
        delay = Math.max(Math.min(60000, 5000 * 2 ** Math.min(++failures, 4)), cause instanceof RoomApiError ? cause.retryAfterMs : 0);
      } finally {
        loading = false;
        if (!terminal && !controller.signal.aborted) { nextAttemptAt = failures ? Date.now() + delay : 0; timer = setTimeout(refresh, delay); }
      }
    }
    void refresh();
    window.addEventListener('online', refresh);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener('online', refresh); };
  }, [auth.accessToken, sessionId]);
  if (error) return <p role="alert" className="room-error">{error}</p>;
  if (!result) return <p role="status" className="room-notice">Loading result…</p>;
  if (history) return <><p className="room-notice">Archived evaluation · historical source provenance may be unavailable.</p><ResultView result={history}/></>;
  return <>
    <aside className="room-notice" aria-label="Assessment limitations">{result.assessmentNotice}</aside>
    {result.status !== 'completed' ? <p role="status" className={result.status === 'failed' ? 'room-error' : 'panel font-bold'}>
      {messages[result.status]}
    </p> : <>
      {result.participantResults[0].total === result.participantResults[1].total &&
        <p className="w-fit rounded-full bg-ink px-4 py-1.5 text-sm font-bold text-accent">Tied totals</p>}
      <div className="grid gap-5 md:grid-cols-2">
        {result.participantResults.map(row => {
          const isYou = row.participantId === auth.userId;
          return <section key={row.participantId} className="panel">
            <h2 className={`rounded-lg px-4 py-4 font-display text-[clamp(20px,3vw,30px)] font-bold tracking-tight tabular-nums ${isYou ? 'bg-ink text-accent' : 'bg-sand text-ink'}`}>
              {isYou ? 'You' : 'Opponent'} · {row.total}/100
            </h2>
            <dl className="my-6 grid gap-4">
              {(Object.keys(labels) as (keyof typeof labels)[]).map(key => (
                <div key={key} className="grid grid-cols-[1fr_auto] items-baseline gap-x-2 text-sm">
                  <dt className="font-bold">{labels[key]}</dt>
                  <dd className="contents">
                    <span className="font-medium text-muted tabular-nums">{row[key]}/25</span>
                    <span aria-hidden="true" className="score-track col-span-2">
                      <span className={`block h-full rounded-full ${isYou ? 'bg-olive' : 'bg-comparison'}`}
                        style={{ width: `${(row[key] * 100) / 25}%` }} />
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
            <h3 className="border-t border-line pt-5 text-sm font-bold">AI feedback</h3>
            <p className="mt-2 text-[15px] leading-relaxed whitespace-pre-wrap text-muted">{row.feedback}</p>
          </section>;
        })}
      </div>
      <p className="text-sm leading-relaxed text-muted">
        Model {result.modelId} · Rubric {result.rubricVersion} · <time dateTime={result.evaluatedAt}>{new Date(result.evaluatedAt).toLocaleString()}</time>
      </p>
    </>}
    {(result.evidenceVerification === 'offline' || result.evidenceVerification === 'live' || result.evidenceVerification === 'web') ? <section aria-label="Claim checks" className="panel space-y-4">
      <h2 className="panel-title">Claim checks</h2>
      <p className="text-sm leading-relaxed text-muted">{result.evidenceVerification === 'web' ? 'AI-assisted checks against retrieved public publisher sources. Check the citations; a single source may be incomplete.' : result.evidenceVerification === 'live' ? 'The example.com claim was checked against a live publisher document. Other checks use offline references.' : 'Checked against offline references.'} These findings are separate from the debate scores.</p>
      {result.claimChecks.length === 0 && <p className="room-notice">{result.evidenceVerification === 'web' ? 'No eligible public factual claims were selected.' : 'No checkable claims matched the offline collection.'}</p>}
      {result.claimChecks.map(claim => <article key={claim.participantId + claim.claimParaphrase} className="space-y-3 border-t border-line pt-4">
        <h3 className="font-bold">{claim.participantId === auth.userId ? 'You' : 'Opponent'} · {claim.claimParaphrase}</h3>
        <p className="text-sm leading-relaxed"><strong className="mr-2 inline-block rounded bg-sand px-2 py-1 capitalize">{claim.verdict.replace('_', ' ')}</strong> {claim.explanation}</p>
        <ul className="space-y-2 text-label leading-relaxed text-muted">{claim.sources.map(source => <li key={source.url}>
          <a className="font-bold text-ink underline underline-offset-4 hover:text-olive" href={source.url} rel="noreferrer" target="_blank">{source.title}</a>
          {' · '}{source.url}{' · accessed '}<time dateTime={source.accessedAt}>{source.accessedAt}</time>
        </li>)}</ul>
      </article>)}
    </section> : <p className="room-notice">{result.evidenceVerification === 'unavailable' ? 'Evidence verification was unavailable.' :
      'Evidence verification is not yet enabled.'}</p>}
  </>;
}
