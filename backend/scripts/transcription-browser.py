"""Synthetic AT-05/06/08 on a disposable local stack. See the Week 3 report."""
import argparse
import base64
import contextlib
import http.server
import json
import os
from pathlib import Path
import shutil
import ssl
import subprocess
import tempfile
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
import uuid

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from websockets.exceptions import ConnectionClosed
from websockets.sync.client import connect
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
WEB = 'http://127.0.0.1:15173'
API = 'http://127.0.0.1:14004'
ISSUER = 'https://127.0.0.1:17443'
PROVIDER = 'http://127.0.0.1:18726'
PHRASES = [('slt', 'The library has lots of books', 'books'),
           ('rms', 'City parks are open to everyone', 'parks')]


def request(url, token=None, body=None):
    headers = {'Authorization': 'Bearer ' + token} if token else {}
    if body is not None:
        headers['Content-Type'] = 'application/json'
    req = Request(url, headers=headers, data=None if body is None else json.dumps(body).encode())
    try:
        with urlopen(req, timeout=5) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, None


def ready(url, proc):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f'Service exited while starting {url}')
        try:
            with urlopen(url, timeout=2) as response:
                if response.status == 200:
                    return
        except (URLError, TimeoutError):
            time.sleep(0.2)
    raise TimeoutError(url)


def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def issuer(stack, tmp, ids):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    def integer(n):
        return base64.urlsafe_b64encode(n.to_bytes((n.bit_length()+7)//8, 'big')).decode().rstrip('=')
    pub = key.public_key().public_numbers()
    jwks = json.dumps({'keys': [{'kty': 'RSA', 'alg': 'RS256', 'kid': 'fixture',
                                  'n': integer(pub.n), 'e': integer(pub.e)}]}).encode()

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.end_headers()
            self.wfile.write(jwks)

        def log_message(self, *args):
            pass

    cert, tls_key = tmp/'cert.pem', tmp/'tls.pem'
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
                    '-out', cert, '-keyout', tls_key], check=True, stderr=subprocess.DEVNULL)
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 17443), Handler)
    stack.callback(server.server_close)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(cert, tls_key)
    server.socket = ctx.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    stack.callback(server.shutdown)
    now = int(time.time())
    tokens = [jwt.encode({'iss': ISSUER, 'aud': 'room-fixture', 'sub': uid,
                          'iat': now, 'exp': now+900}, key, algorithm='RS256',
                         headers={'kid': 'fixture'}) for uid in ids]
    return cert, tokens


def run(timing):
    if urlparse(os.environ['DATABASE_URL']).path != '/m4_acceptance':
        raise ValueError('Use a disposable migrated database named m4_acceptance')
    ids = [str(uuid.uuid4()) for _ in range(3)]
    def prisma(code):
        cmd = "const p = new (require('@prisma/client').PrismaClient)();" + \
              "const ids=JSON.parse(process.env.FIXTURE_IDS); (async()=>{" + code + \
              "})().finally(()=>p.$disconnect())"
        return subprocess.check_output(['node', '-e', cmd], cwd=ROOT/'backend',
                                       env={**os.environ, 'FIXTURE_IDS': json.dumps(ids)})

    with contextlib.ExitStack() as stack:
        tmp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        cert, tokens = issuer(stack, tmp, ids)
        prisma('await p.user.createMany({data:ids.map(id=>({id}))})')
        stack.callback(prisma, 'await p.room.deleteMany({where:{creatorId:ids[0]}});'
                              'await p.user.deleteMany({where:{id:{in:ids}}})')
        def launch(cmd, cwd, env, log=subprocess.DEVNULL):
            proc = subprocess.Popen(cmd, cwd=cwd, env={**os.environ, **env}, stdout=log, stderr=log)
            stack.callback(stop, proc)
            return proc

        def start_provider():
            proc = launch([os.environ['WLK_BIN'], 'serve', '--host', '127.0.0.1', '--port', '18726',
                           '--model_dir', os.environ['MODEL_DIR'], '--backend-policy', 'localagreement',
                           '--backend', 'faster-whisper', '--pcm-input', '--warmup-file', '',
                           '--log-level', 'WARNING'], tmp,
                          {'HF_HUB_OFFLINE': '1', 'HF_HUB_DISABLE_TELEMETRY': '1',
                           'OMP_NUM_THREADS': '2', 'OPENBLAS_NUM_THREADS': '1'})
            ready(PROVIDER+'/health', proc)
            return proc

        api_log = stack.enter_context(tempfile.TemporaryFile())
        def start_api():
            proc = launch(['node', 'dist/index.js'], ROOT/'backend', {
                'PORT': '14004', 'NODE_ENV': 'test', 'NODE_EXTRA_CA_CERTS': str(cert),
                'AUTH_ISSUER': ISSUER, 'AUTH_AUDIENCE': 'room-fixture', 'AUTH_JWKS_URL': ISSUER+'/keys',
                'WHISPERLIVEKIT_URL': PROVIDER.replace('http:', 'ws:'), 'ALLOWED_ORIGINS': WEB,
                'RATE_LIMIT_IP_MAX': '10000'}, api_log)
            ready(API+'/health', proc)
            return proc

        provider, backend = start_provider(), start_api()
        vite = launch(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '15173'],
                      ROOT/'frontend', {'API_PROXY_TARGET': API})
        ready(WEB, vite)
        pw = stack.enter_context(sync_playwright())
        pages = []
        for i, (voice, phrase, _) in enumerate(PHRASES):
            wav = tmp/f'{voice}.wav'
            subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
                            f'flite=text={phrase}:voice={voice}', '-af',
                            'adelay=6000,apad=pad_dur=90' if timing else 'apad=pad_dur=1',
                            '-ar', '48000', '-ac', '1', str(wav)], check=True)
            browser = pw.chromium.launch(executable_path=shutil.which('chromium'), args=[
                '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
                '--use-file-for-fake-audio-capture='+str(wav), '--autoplay-policy=no-user-gesture-required'])
            stack.callback(browser.close)
            page = browser.new_page(permissions=['microphone'])
            page.set_default_timeout(30000)
            page.add_init_script("""
                window.eventSockets = new Set();
                window.WebSocket = class extends WebSocket {
                  constructor(url, ...rest) {
                    super(url, ...rest);
                    if (new URL(url, location.href).pathname === '/api/events') {
                      window.eventSockets.add(this);
                      this.addEventListener('close', () => window.eventSockets.delete(this));
                    }
                  }
                };
            """)
            if timing:
                page.add_init_script(path=ROOT/'backend/scripts/transcription-timing.js')
            page.goto(WEB+'/lobby')
            page.evaluate("async s => (await import('/src/lib/auth-session.ts')).setAuthSession(s)",
                          {'userId': ids[i], 'accessToken': tokens[i]})
            pages.append(page)
        a, b = pages
        a.get_by_label('Topic', exact=True).fill('Synthetic transcription acceptance')
        a.get_by_role('button', name='Create room', exact=True).click()
        invite = a.locator('code').inner_text()
        b.get_by_label('Invite code').fill(invite)
        b.get_by_role('button', name='Join room', exact=True).click()
        for page in pages:
            page.get_by_role('checkbox').check()
            page.get_by_role('button', name='Ready', exact=True).click()
            page.get_by_role('button', name='Connect microphone').click()
            expect(page.get_by_text('Microphone connected', exact=True)).to_be_visible(timeout=40000)
        a.get_by_role('button', name='Start discussion').click()
        for page in pages:
            expect(page.get_by_role('button', name='Mute', exact=True)).to_be_visible(timeout=40000)
        room_id = a.url.split('room=')[1]
        status, room = request(API+'/api/rooms/'+room_id, tokens[0])
        assert status == 200
        session = room['session']['id']
        path = API+'/api/sessions/'+session
        def snapshot():
            status, snap = request(path+'/transcript', tokens[0])
            assert status == 200, f'Snapshot returned HTTP {status}'
            return snap

        def attributed(prior=frozenset()):
            deadline = time.monotonic()+70
            while time.monotonic() < deadline:
                snap = snapshot()
                rows = [s for s in snap['segments'] if s['segmentId'] not in prior]
                assert all(s['isFinal'] and s['attributionStatus']=='verified' for s in rows)
                texts = [' '.join(s['text'].lower() for s in rows if s['participantId']==uid) for uid in ids[:2]]
                if all(marker in texts[i] and marker not in texts[1-i]
                       for i, (_, _, marker) in enumerate(PHRASES)):
                    return snap
                time.sleep(0.5)
            raise AssertionError('Both expected markers did not reach their authenticated owners')

        if timing:
            # Every active microphone gets one clip after six seconds of lead-in.
            # Stop before a second loop, so each marker has exactly one source utterance.
            # Observe through silence. ASR may substitute the final word, so time
            # the last rendered final for each account independently of its spelling.
            time.sleep(25)
            stats = [page.evaluate('window.readTiming()') for page in pages]
            finals = snapshot()['segments']
            assert all(s['isFinal'] for s in finals)
            measurements = []
            for i in range(2):
                def signal(side, name):
                    signals = [s for s in stats[side]['probes'][name] if s['onset'] is not None]
                    assert len(signals) == 1, f'Ambiguous {name} signal'
                    return signals[0]
                sender = signal(i, 'local')
                receiver = signal(1-i, 'remote')
                measurements.append({'voice': PHRASES[i][0],
                                     'heard': ' '.join(s['text'] for s in finals if s['participantId']==ids[i]),
                                     'audioToPeerMs': round(receiver['onset']-sender['onset']),
                                     'endToOwnPanelMs': round(stats[i]['painted']['local']-sender['end']),
                                     'endToPeerPanelMs': round(stats[1-i]['painted']['remote']-sender['end'])})
            print(json.dumps({'measurements': measurements, 'network': [
                {k: v for k, v in stat.items() if k not in ('probes', 'painted')} for stat in stats]}))
            assert request(path+'/finish', tokens[0], {})[0] == 200
            return
        attributed()
        for i, page in enumerate(pages):
            for j, (_, _, marker) in enumerate(PHRASES):
                row = page.get_by_label('Transcript', exact=True).locator('li').filter(has_text=marker).first
                expect(row).to_contain_text('Speaker (you)' if i == j else 'Opponent')
        print('PASS two browser microphone tracks, final-only provider text and both labeled panels', flush=True)
        assert request(path+'/transcript')[0] == 401
        assert request(path+'/transcript', tokens[2])[0] == 404
        assert request(path+'/finish', tokens[0], {'transcript': 'fixture-change'})[0] == 400
        assert request(path+'/transcript', tokens[0], {'text': 'fixture-change'})[0] == 404
        for outsider in (True, False):
            with connect(API.replace('http:', 'ws:')+'/api/events', origin=WEB, proxy=None) as ws:
                ws.send(json.dumps({'session_id': session, 'authorization': 'Bearer '+tokens[2 if outsider else 0]}))
                if not outsider:
                    assert json.loads(ws.recv(timeout=5))['type'] == 'session.state'
                    ws.send(json.dumps({'type': 'transcript.segment', 'text': 'fixture-change'}))
                try:
                    ws.recv(timeout=5)
                except ConnectionClosed as error:
                    assert error.rcvd is not None and error.rcvd.code == 1008
                else:
                    raise AssertionError('Expected the server to close the subscription')
        print('PASS transcript authorization and rejected HTTP and WebSocket writes', flush=True)
        # Close just the event connections. Observe the actual new snapshot HTTP response.
        with b.expect_response(lambda r: r.url.endswith('/transcript') and r.status == 200):
            b.evaluate("window.eventSockets.forEach(ws => ws.close(4000))")
        expect(b.get_by_label('Transcript', exact=True)).to_contain_text('books', timeout=15000)
        stop(provider)
        prior = {s['segmentId'] for s in snapshot()['segments']}
        start_provider()
        recovered = attributed(prior)
        assert recovered['status'] == 'degraded'
        print('PASS reconnect snapshot and provider recovery on both existing publications', flush=True)
        stop(backend)
        start_api()
        old = {s['segmentId'] for s in recovered['segments']}
        fresh = attributed(old)
        assert fresh['status'] == 'degraded' and old.isdisjoint(s['segmentId'] for s in fresh['segments'])
        assert request(API+'/api/rooms/'+room_id, tokens[0])[1]['session']['evaluationStatus'] == 'unavailable'
        print('PASS backend restart discarded old segments and resumed both streams', flush=True)
        expect(a.get_by_label('Transcript', exact=True)).to_contain_text('books', timeout=20000)
        a.evaluate("async () => (await import('/src/lib/auth-session.ts')).setAuthSession(null)")
        expect(a.get_by_label('Transcript', exact=True)).to_have_count(0)
        expect(a.get_by_text('Sign in to create or join a room.')).to_be_visible()
        b.once('dialog', lambda dialog: dialog.accept())
        b.get_by_role('button', name='End discussion').click()
        expect(b.get_by_label('Transcript', exact=True)).to_have_count(0)
        expect(b.get_by_text('10 minutes · ended', exact=True)).to_be_visible(timeout=20000)
        assert request(path+'/transcript', tokens[1])[0] == 409
        terminal = json.loads(prisma('console.log(JSON.stringify(await p.debateSession.findFirstOrThrow('
                                    '{where:{room:{creatorId:ids[0]}},select:{captureComplete:true,evaluationStatus:true}})))'))
        assert terminal == {'captureComplete': False, 'evaluationStatus': 'UNAVAILABLE'}
        # pg_dump runs against the same disposable database used by the fixture.
        if os.environ.get('M4_CHECK_COMPOSE_DUMP') == '1':
            database = urlparse(os.environ['DATABASE_URL'])
            dump = subprocess.check_output(['docker', 'compose', 'exec', '-T', 'postgres',
                                            'pg_dump', '-U', database.username, 'm4_acceptance'], cwd=ROOT)
            assert all(marker.encode() not in dump.lower() for _, _, marker in PHRASES)
            print('PASS synthetic transcript markers absent from the terminal database dump')
        api_log.seek(0)
        records = api_log.read().lower()
        assert all(marker.encode() not in records for _, _, marker in PHRASES)
        print('PASS local sign-out, terminal cleanup, incomplete capture and API log marker check')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timing", action="store_true", help="measure a single utterance per browser")
    run(parser.parse_args().timing)
