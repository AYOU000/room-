"""Exercise the laptop installer on a clean, disposable GitHub-hosted runner."""
import http.client
import json
import os
import secrets
import ssl
import subprocess
import sys

from staging import CERT, LOCAL, ROOT


def staging(*args):
    subprocess.run([sys.executable, 'backend/scripts/staging.py', *args], cwd=ROOT, check=True)


def auth(path, data, status):
    conn = http.client.HTTPSConnection('127.0.0.1', 18443, context=ssl.create_default_context(cafile=str(CERT)),
                                       timeout=15)
    try:
        conn.request('POST', '/api/auth/' + path, json.dumps(data),
                     {'Origin': 'https://127.0.0.1:18443', 'Content-Type': 'application/json'})
        response = conn.getresponse()
        if response.status != status:
            raise SystemExit(f'{path} returned HTTP {response.status}')
        cookies = response.headers.get_all('Set-Cookie') or []
        if (len(cookies) != 2 or not any('HttpOnly' in c for c in cookies) or
                not all('Secure' in c and 'SameSite=Strict' in c for c in cookies)):
            raise SystemExit('Missing production session cookie flags')
        return json.loads(response.read())['user']['id']
    finally:
        conn.close()


if __name__ == '__main__':
    if os.getenv('RUNNER_ENVIRONMENT') != 'github-hosted' or LOCAL.exists() or (ROOT/'.env').exists():
        sys.exit('Use a fresh GitHub-hosted runner.')
    identity = dict(email=secrets.token_hex(10)+'@example.test', password=secrets.token_hex(20)+'Ab9!')
    staging('start', '127.0.0.1')
    try:
        user = auth('register', dict(identity, displayName='Staging'), 201)
        ca = CERT.read_bytes()
        staging('stop')
        staging('start')
        staging('verify')
        if ca != CERT.read_bytes() or auth('login', identity, 200) != user:
            sys.exit('Certificate authority or account changed across restart')
        print('PASS: account, production cookie flags and local CA verified after Compose recreation.')
    finally:
        staging('stop')
