"""Local integration test for the production ICE overlay. See OPERATIONS.md."""
import asyncio
import json
import os
from pathlib import Path
import secrets
import shutil
import ssl
import subprocess
import sys
import tempfile
import time

from aioice.turn import create_turn_endpoint
import jwt
from livekit.protocol.rtc import SignalResponse
from websockets.sync.client import connect

ROOT = Path(__file__).resolve().parents[2]


async def allocate(server, cert):
    for transport, port in [('udp', 3478), ('tcp', 443)]:
        context = ssl.create_default_context(cafile=cert) if transport == 'tcp' else None
        relay, _ = await asyncio.wait_for(create_turn_endpoint(
            asyncio.DatagramProtocol, ('127.0.0.1', port), server.username,
            server.credential, ssl=context, transport=transport,
        ), timeout=10)
        try:
            assert relay.get_extra_info('sockname')[1] > 0
        finally:
            relay.close()
            await asyncio.sleep(0.1)


def smoke(work):
    # Never read the developer's credentials or target an existing Compose project.
    for name in ['docker-compose.yml', 'infra/docker-compose.turn.yml', '.env.example',
                 'backend/scripts/configure-local.py', 'infra/init-app-role.sh']:
        (work / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, work / name)
    subprocess.run([sys.executable, 'backend/scripts/configure-local.py'], cwd=work, check=True)
    cert = work / '.local/turn.crt'
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                    '-keyout', work / '.local/turn.key', '-out', cert, '-subj', '/CN=turn.test',
                    '-addext', 'subjectAltName=DNS:turn.test,IP:127.0.0.1'],
                   check=True, stderr=subprocess.PIPE)
    env = {k: os.environ[k] for k in ('PATH', 'HOME', 'DOCKER_HOST', 'XDG_RUNTIME_DIR') if k in os.environ}
    env.update(APP_BIND_IP='127.0.0.2', TURN_BIND_IP='127.0.0.1', TURN_DOMAIN='turn.test',
               TURN_CERT_DIR='./.local', ICE_USE_EXTERNAL_IP='false', ICE_NODE_IP='127.0.0.1')
    command = ['docker', 'compose', '-p', 'turn_' + secrets.token_hex(6), '-f', 'docker-compose.yml',
               '-f', 'infra/docker-compose.turn.yml', '--profile', 'production']

    def compose(*args):
        return subprocess.check_output([*command, *args], cwd=work, env=env)

    env['MEDIA_BIND_IP'] = '192.0.2.10'
    ports = json.loads(compose('config', '--format', 'json'))['services']['livekit']['ports']
    assert {p['target']: p['host_ip'] for p in ports} == {
        7880: '127.0.0.1', 7881: '192.0.2.10', 7882: '192.0.2.10',
        3478: '192.0.2.10', 5349: '127.0.0.1',
    }
    del env['MEDIA_BIND_IP']
    services = json.loads(compose('config', '--format', 'json'))['services']
    assert all(p['host_ip'] == '127.0.0.2' for p in services['tls']['ports'])
    assert all(p['host_ip'] == '127.0.0.1' for p in services['livekit']['ports'])
    api = services['backend']['environment']
    token = jwt.encode({'iss': api['LIVEKIT_API_KEY'], 'sub': 'probe', 'exp': int(time.time()) + 120,
                        'video': {'roomJoin': True, 'room': 'probe'}}, api['LIVEKIT_API_SECRET'])
    try:
        compose('up', '-d', '--wait', '--wait-timeout', '60', 'livekit')
        with connect('ws://127.0.0.1:7880/rtc?protocol=15', proxy=None,
                     additional_headers={'Authorization': 'Bearer ' + token}) as socket:
            join = SignalResponse.FromString(socket.recv(timeout=10)).join
            server = next(s for s in join.ice_servers if 'turns:turn.test:443?transport=tcp' in s.urls)
            assert 'turn:127.0.0.1:3478?transport=udp' in server.urls
            assert server.username and server.credential
            asyncio.run(allocate(server, cert))
    finally:
        compose('down')
    print('PASS: LiveKit join, authenticated TURN/UDP and TURN/TLS allocations')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as directory:
        smoke(Path(directory))
