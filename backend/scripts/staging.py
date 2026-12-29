"""Start or verify a persistent, private ROOM installation on the host laptop."""
import argparse
import base64
import hashlib
import http.client
import ipaddress
import json
from pathlib import Path
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request

from parakeet_models import ROOT, verify

LOCAL = ROOT / '.local'
LAB = LOCAL / 'laptops'
CERT = LAB / 'room-lab.crt'
RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/'
ARCHIVE = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2'
SHA = '32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775'


def lab(*args):
    subprocess.run([sys.executable, str(ROOT/'backend/scripts/laptop-lab.py'), *args],
                   cwd=ROOT, check=True)


def download(name, path, digest):
    h = hashlib.sha256()
    with urllib.request.urlopen(RELEASE + name, timeout=120) as response, path.open('xb') as target:
        if not response.geturl().startswith('https://'):
            raise ValueError('Expected an HTTPS model download')
        for chunk in iter(lambda: response.read(1024 * 1024), b''):
            h.update(chunk)
            target.write(chunk)
    if h.hexdigest() != digest:
        raise ValueError(f'Unexpected digest for {name}. No model installed.')


def install():
    models = LOCAL/'parakeet'
    if models.is_symlink() or models.exists():
        print('Using verified model set', verify(models))
        return
    print('Downloading pinned English model and voice detector (about 483 MB).', flush=True)
    with tempfile.TemporaryDirectory(dir=LOCAL) as temp:
        base = Path(temp)
        files = base/'files'
        files.mkdir()
        download(ARCHIVE, base/ARCHIVE, SHA)
        manifest = {name: digest for digest, name in
                    (line.split() for line in (ROOT/'infra/parakeet-split.sha256').read_text().splitlines())}
        vad = 'silero_vad.onnx'
        download(vad, files/vad, manifest.pop(vad))
        with tarfile.open(base/ARCHIVE, mode='r|bz2') as archive:
            for item in archive:
                name = Path(item.name).name
                if name not in manifest:
                    continue
                if not item.isfile():
                    raise ValueError('Unexpected model file type')
                with archive.extractfile(item) as source, (files/name).open('xb') as target:
                    shutil.copyfileobj(source, target)
        verify(files)
        files.rename(models)


def configured_ip():
    env = LAB/'lab.env'
    if not env.exists():
        return None
    return next(line.split('=', 1)[1] for line in env.read_text().splitlines() if line.startswith('LAB_IP='))


def local_address(requested, saved):
    if saved and requested and requested != saved:
        raise ValueError('Address differs from existing installation. Keep its IP or use a fresh directory.')
    address = ipaddress.IPv4Address(saved or requested or input('Host Wi-Fi or VPN IPv4 address: ').strip())
    if not any(address in ipaddress.IPv4Network(cidr) for cidr in (
            '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '127.0.0.1/32')):
        raise ValueError('Expected a private Wi-Fi or VPN address, or 127.0.0.1 for host-only testing.')
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind((str(address), 0))
        except OSError as exc:
            raise ValueError('This address is not available on this laptop. Connect to the selected network.') from exc
    return str(address)


def probe(ip, context, port, path, expected, origin=None):
    headers = {}
    if origin:
        headers = {'Connection': 'Upgrade', 'Upgrade': 'websocket', 'Origin': origin,
                   'Sec-WebSocket-Version': '13',
                   'Sec-WebSocket-Key': base64.b64encode(secrets.token_bytes(16)).decode()}
    conn = http.client.HTTPSConnection(ip, port, context=context, timeout=8)
    try:
        conn.request('GET', path, headers=headers)
        response = conn.getresponse()
        if response.status != expected:
            raise ValueError(f'Unexpected HTTP {response.status} on {port}{path}, expected {expected}.')
        if path == '/health' and json.loads(response.read(4096)).get('status') != 'ok':
            raise ValueError('Unhealthy API')
    finally:
        conn.close()


def confirm(ip):
    # Copy only the public certificate. The CA key stays in the private Caddy volume.
    for attempt in range(10):
        try:
            lab('certificate')
            context = ssl.create_default_context(cafile=str(CERT))
            probe(ip, context, 18443, '/', 200)
            probe(ip, context, 18443, '/health', 200)
            probe(ip, context, 19443, '/', 200)
            probe(ip, context, 18443, '/api/events', 101, f'https://{ip}:18443')
            probe(ip, context, 19443, '/rtc', 403, 'https://untrusted.invalid')
            break
        except (OSError, http.client.HTTPException, subprocess.CalledProcessError):
            if attempt == 9:
                raise
            time.sleep(2)
    der = ssl.PEM_cert_to_DER_cert(CERT.read_text())
    print('Verified web UI, API, trusted TLS, event WSS and rejection of a foreign media upgrade.')
    print('Public CA certificate:', CERT)
    print('SHA-256 fingerprint:', hashlib.sha256(der).digest().hex(':').upper())
    print('Host only' if ip == '127.0.0.1' else 'Both laptops', f'https://{ip}:18443')
    print('Media signaling', f'wss://{ip}:19443')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('start', 'verify', 'stop'))
    parser.add_argument('address', nargs='?', help='Host laptop private IPv4 on first start')
    args = parser.parse_args()
    if LOCAL.is_symlink() or LAB.is_symlink() or CERT.is_symlink():
        raise ValueError('Use a private installation directory without symbolic links.')
    if args.command == 'stop':
        lab('down')
        return
    saved = configured_ip()
    if args.command == 'verify' and not saved:
        raise ValueError('Start ROOM first.')
    ip = local_address(args.address, saved)
    if args.command == 'start':
        if not saved:
            lab('prepare', ip)
        lab('check')
        install()
        lab('up')
    lab('health')
    confirm(ip)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.CalledProcessError, http.client.HTTPException, tarfile.TarError) as error:
        sys.exit(f'Staging could not be verified. {error}')
