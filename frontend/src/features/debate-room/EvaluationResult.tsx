import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useAuthSession, type AuthSession } from '../../lib/auth-session';
import { roomRequest, RoomApiError } from '../../lib/room-api';

type Score = { participantId: string; argumentQuality: number; reasoning: number; relevance: number;
  persuasiveness: number; total: number; feedback: string };
type Metadata = { sessionId: string; rubricVersion: string; assessmentNotice: string; evidenceVerification: 'disabled'; claimChecks: [] };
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
  return <main className="mx-auto max-w-3xl space-y-4 py-10">
    <h1 className="text-3xl font-bold">Debate result</h1>
    {auth && sessionId ? <MemberResult key={auth.userId + '/' + sessionId} auth={auth} sessionId={sessionId}/> :
      <p role="status">Sign in to view your result.</p>}
  </main>;
}
function MemberResult({ auth, sessionId }: { auth: AuthSession; sessionId: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loading = false;
    let terminal = false;
    async function refresh() {
      if (loading || terminal || controller.signal.aborted) return;
      loading = true;
      clearTimeout(timer);
      try {
        const next = await roomRequest<Result>(auth.accessToken, '/sessions/' + encodeURIComponent(sessionId) + '/result', 'GET', undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (next.sessionId !== sessionId) throw new Error();
        terminal = next.status !== 'pending' && next.status !== 'processing';
        setResult(next);
        setError('');
      } catch (cause) {
        if (controller.signal.aborted) return;
        terminal = cause instanceof RoomApiError && [401, 403, 404].includes(cause.status);
        setResult(null);
        setError(cause instanceof RoomApiError ? cause.message : 'Unable to load the result. Reconnecting…');
      } finally {
        loading = false;
        if (!terminal && !controller.signal.aborted) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    window.addEventListener('online', refresh);
    return () => { controller.abort(); clearTimeout(timer); window.removeEventListener('online', refresh); };
  }, [auth.accessToken, sessionId]);
  if (error) return <p role="alert">{error}</p>;
  if (!result) return <p role="status">Loading result…</p>;
  return <>
    <p>{result.assessmentNotice}</p>
    {result.status !== 'completed' ? <p role="status">{messages[result.status]}</p> : <>
      {result.participantResults[0].total === result.participantResults[1].total && <p>Tied totals</p>}
      {result.participantResults.map(row => <section key={row.participantId} className="rounded border p-4">
        <h2 className="font-bold">{row.participantId === auth.userId ? 'You' : 'Opponent'} · {row.total}/100</h2>
        <dl>{(Object.keys(labels) as (keyof typeof labels)[]).map(key => <div key={key} className="flex gap-2"><dt>{labels[key]}</dt><dd>{row[key]}/25</dd></div>)}</dl>
        <p>{row.feedback}</p>
      </section>)}
      <p>Model {result.modelId} · Rubric {result.rubricVersion} · <time dateTime={result.evaluatedAt}>{new Date(result.evaluatedAt).toLocaleString()}</time></p>
    </>}
    <p>Evidence verification is not yet enabled.</p>
  </>;
}
