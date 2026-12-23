import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderRoute } from '../../test/render';
import { setAuthSession } from '../../lib/auth-session';

const path = '/sessions/synthetic-session/result';
const assessmentNotice = 'AI assessment of debate content. Scores and feedback can be wrong.';
const feedback = '<img src=x onerror=alert(1)>';
const row = { participantId:'alice',argumentQuality:20,reasoning:18,relevance:21,persuasiveness:17,total:76,feedback };
const result = (status: string) => ({ sessionId:'synthetic-session',status,assessmentNotice,rubricVersion:'v0.1',modelId:'fixture',
  evaluatedAt:'2026-11-01T10:00:00.000Z',participantResults:status === 'completed' ? [row,{...row,participantId:'bob'}] : [] });
function server(read: (init: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch',vi.fn((url: string, init: RequestInit) => url.endsWith('/result') ? read(init) : Promise.resolve(Response.json({status:'ok'}))));
}
beforeEach(() => setAuthSession({userId:'alice',accessToken:'fixture-alice'}));
afterEach(() => act(() => setAuthSession(null)));
it('loads the result through an expired access token using the refresh cookie flow', async () => {
 document.cookie = 'room_csrf_token=fixture-csrf; path=/';
 vi.stubGlobal('fetch',vi.fn(async (url: string, init: RequestInit) => {
  if (url.endsWith('/auth/refresh')) return Response.json({accessToken:'renewed',user:{id:'alice',displayName:'Alice',email:'alice@example.test'}});
  if (url.endsWith('/result')) return (init.headers as Record<string,string>).Authorization === 'Bearer renewed' ?
   Response.json(result('completed')) : Response.json({error:{code:'UNAUTHENTICATED'}},{status:401});
  return Response.json({status:'ok'});
 }));
 try {
  renderRoute(path);
  expect(await screen.findByText('Tied totals')).toBeInTheDocument();
  expect(screen.queryByText('Sign in again to continue.')).toBeNull();
  expect(vi.mocked(fetch).mock.calls.filter(([url])=>String(url).endsWith('/auth/refresh'))).toHaveLength(1);
 } finally { document.cookie = 'room_csrf_token=; max-age=0; path=/'; }
});
it.each(['pending','processing','failed','unavailable'])('renders %s without scores',async status => {
  server(async () => Response.json(result(status)));
  renderRoute(path);
  expect(await screen.findByText(assessmentNotice)).toBeInTheDocument();
  expect(screen.getByText(/Evidence verification is not yet enabled/)).toBeInTheDocument();
  expect(screen.getByText(status === 'processing' ? /Evaluating the debate/ : new RegExp('Evaluation ' + status))).toBeInTheDocument();
  expect(screen.queryByText(/\/100/)).toBeNull();
});
it('refreshes on reconnect and renders tied totals and markup as plain text',async () => {
  const read = vi.fn().mockResolvedValueOnce(Response.json(result('processing'))).mockResolvedValueOnce(Response.json(result('completed')));
  server(read);
  renderRoute(path);
  await screen.findByText(/Evaluating the debate/);
  act(() => window.dispatchEvent(new Event('online')));
  await screen.findByText('Tied totals');
  expect(screen.getByText('You · 76/100')).toBeInTheDocument();
  expect(screen.getAllByText(feedback)).toHaveLength(2);
  expect(document.querySelector('img[src="x"]')).toBeNull();
  expect(read.mock.calls[1][0].headers.Authorization).toBe('Bearer fixture-alice');
});
it('removes scores on account switch, rejects access and clears the view on sign-out',async () => {
  server(async init => (init.headers as Record<string,string>).Authorization === 'Bearer fixture-alice' ?
    Response.json(result('completed')) : Response.json({error:{code:'NOT_FOUND'}},{status:404}));
  renderRoute(path);
  await screen.findByText('You · 76/100');
  act(() => setAuthSession({userId:'other',accessToken:'fixture-other'}));
  expect(screen.queryByText('Tied totals')).toBeNull();
  expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
  act(() => setAuthSession(null));
  expect(screen.getByText('Sign in to view your result.')).toBeInTheDocument();
});
it('discards a response that arrives after sign-out',async () => {
  let release!: () => void;
  const read = vi.fn(() => new Promise<Response>(resolve => {release=() => resolve(Response.json(result('completed')));}));
  server(read);
  renderRoute(path);
  await waitFor(() => expect(read).toHaveBeenCalled());
  act(() => setAuthSession(null));
  await act(async () => release());
  expect(screen.queryByText('Tied totals')).toBeNull();
});
it('renders retrieved source metadata, attribution and missing evidence on the member result',async () => {
  const source = {title:'RFC 9110',url:'https://www.rfc-editor.org/rfc/rfc9110.html#section-4.2.1',accessedAt:'2026-12-01T12:00:00.000Z'};
  server(async () => Response.json({...result('completed'),evidenceVerification:'offline',claimChecks:[
    {participantId:'alice',claimParaphrase:'HTTP default port',verdict:'supported',explanation:'The reference specifies port 80.',sources:[source]},
    {participantId:'bob',claimParaphrase:'Library adoption',verdict:'insufficient_evidence',explanation:'No relevant source.',sources:[]},
  ]}));
  renderRoute(path);
  expect(await screen.findByRole('link',{name:source.title})).toHaveAttribute('href',source.url);
  expect(screen.getByText(source.accessedAt)).toBeInTheDocument();
  expect(screen.getByText('insufficient evidence')).toBeInTheDocument();
  expect(screen.getByText('Opponent · Library adoption')).toBeInTheDocument();
});

it('displays the live claim citation and its UTC access time',async()=>{
  const source = {title:'RFC 2606',url:'https://www.rfc-editor.org/rfc/rfc2606.txt',accessedAt:'2026-12-09T10:44:06.311Z'};
  server(async()=>Response.json({...result('completed'),evidenceVerification:'live',claimChecks:[
    {participantId:'alice',claimParaphrase:'Reserved use of example.com in documentation.',verdict:'supported',explanation:'Publisher passage matched.',sources:[source]}]}));
  renderRoute(path);
  expect(await screen.findByRole('link',{name:source.title})).toHaveAttribute('href',source.url);
  expect(screen.getByText(source.accessedAt)).toBeInTheDocument();
  expect(screen.getByText(/checked against a live publisher document/)).toBeInTheDocument();
});

it('keeps the official criterion bars and feedback with the correct speaker when the opponent is first', async () => {
  const other = { ...row, participantId: 'bob', reasoning: 14, total: 72, feedback: 'Opponent feedback' };
  server(async () => Response.json({ ...result('completed'), participantResults: [other, row], evidenceVerification: 'unavailable' }));
  renderRoute(path);

  const opponent = (await screen.findByRole('heading', { name: 'Opponent · 72/100' })).closest('section')!;
  const own = screen.getByRole('heading', { name: 'You · 76/100' }).closest('section')!;
  expect(opponent).toHaveTextContent('Opponent feedback');
  expect(own).toHaveTextContent(feedback);
  expect(opponent).toHaveTextContent('14/25');
  expect(own).toHaveTextContent('18/25');
  expect(opponent.querySelectorAll('dd [aria-hidden] > span')[1]).toHaveStyle({ width: '56%' });
  expect(own.querySelectorAll('dd [aria-hidden] > span')[1]).toHaveStyle({ width: '72%' });
  expect(screen.queryByText('Tied totals')).toBeNull();
  expect(screen.getByText('Evidence verification was unavailable.')).toBeInTheDocument();
});
