"""Private two-laptop rehearsal. Never selects the default Compose project."""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys

from parakeet_models import verify

root = Path(__file__).resolve().parents[2]
lab = root / '.local/laptops'
os.chdir(root)
parser = argparse.ArgumentParser()
parser.add_argument('command', choices=['prepare', 'check', 'up', 'status', 'health', 'certificate', 'down'])
parser.add_argument('address', nargs='?', type=ipaddress.IPv4Address)
args = parser.parse_args()


def allowed(ip):
    return ip and (str(ip) == '127.0.0.1' or any(ip in ipaddress.IPv4Network(net) for net in
                   ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10')))


if args.command == 'prepare':
    ip = args.address
    if not allowed(ip):
        parser.error('Provide a private IPv4 address of the host LAN or private VPN interface.')
    if lab.exists():
        sys.exit('Lab already exists. Use check or a fresh clone for a different address.')
    lab.mkdir(mode=0o700, parents=True)
    os.umask(0o077)
    key, secret = secrets.token_hex(16), secrets.token_hex(32)
    variables = dict(LAB_IP=str(ip), COMPOSE_PROJECT_NAME='room_lab_' + secrets.token_hex(5),
                     LOCAL_UID=str(getattr(os, 'getuid', lambda: 1000)()),
                     LOCAL_GID=str(getattr(os, 'getgid', lambda: 1000)()),
                     POSTGRES_PASSWORD=secrets.token_hex(24), POSTGRES_APP_PASSWORD=secrets.token_hex(24),
                     LIVEKIT_API_KEY=key, LIVEKIT_API_SECRET=secret, AUTH_JWT_SECRET=secrets.token_hex(32),
                     EDGE_SUBNET='172.30.63.0/24', FRONTEND_PROXY_IP='172.30.63.10', TLS_PROXY_IP='172.30.63.11',
                     WHISPERLIVEKIT_URL='ws://transcription:8000', ASR_MODEL_DIR='./.local/models',
                     CONSENT_VERSION='privacy-evidence-v2')
    variables.update(ASR_THREADS='1', ASR_WORKERS='2',
                     PARAKEET_IMAGE=variables['COMPOSE_PROJECT_NAME'] + '-parakeet')
    (lab/'lab.env').write_text(''.join(f'{k}={v}\n' for k,v in variables.items()))
    (lab/'livekit.yaml').write_text(f"""port: 7880
log_level: warn
rtc:
  tcp_port: 17981
  udp_port: 17982
  use_external_ip: false
  node_ip: {ip}
keys:
  {key}: {secret}
webhook:
  api_key: {key}
  urls: [http://backend:4000/api/webhooks/livekit]
""")
    template = Path('frontend/nginx.conf').read_text()
    (lab/'nginx.conf').write_text(template.replace('172.30.50.11', variables['TLS_PROXY_IP']))
    for path in (lab/'nginx.conf', Path('infra/Caddyfile.laptops')):
        path.chmod(0o644)
    Path('infra/init-app-role.sh').chmod(0o755)
    scope = 'Host only' if ip.is_loopback else 'Both laptops'
    print(f'{scope}: https://{ip}:18443   Media: wss://{ip}:19443')

envfile = lab/'lab.env'
if not envfile.is_file():
    sys.exit('Run prepare first.')
# Ignore inherited application credentials, profile overrides and project names.
env = {k:v for k,v in os.environ.items() if k in (
    'HOME','USER','PATH','SYSTEMROOT','USERPROFILE','APPDATA','LOCALAPPDATA','PROGRAMDATA',
    'PROGRAMFILES','TEMP','TMP','XDG_RUNTIME_DIR','DOCKER_CONFIG')}
cmd = ['docker','compose','--env-file',str(envfile),'-f','docker-compose.yml',
       '-f','infra/compose.laptops.yml','-f','infra/compose.parakeet.yml',
       '--profile','production','--profile','transcription']
config = json.loads(subprocess.check_output(cmd+['config','--format','json'],env=env))
services = config['services']
ip = services['tls']['environment']['LAB_IP']
published = {(name, p.get('host_ip'), str(p['published']), p['protocol'])
             for name, service in services.items() for p in service.get('ports', [])}
expected = {('tls', ip, '18443', 'tcp'), ('tls', ip, '19443', 'tcp'),
            ('livekit', ip, '17981', 'tcp'), ('livekit', ip, '17982', 'udp')}
api = services['backend']['environment']
if (not allowed(ipaddress.IPv4Address(ip)) or published != expected or not config['name'].startswith('room_lab_')
        or api['LIVEKIT_PUBLIC_URL'] != f'wss://{ip}:19443' or api['ALLOWED_ORIGINS'] != f'https://{ip}:18443'
        or api['WHISPERLIVEKIT_URL'] != 'ws://transcription:8000' or api['ENABLE_DEV_MEDIA_TOKENS'] != 'false'
        or api['EVALUATION_APPROVED'] != 'false' or api['EVIDENCE_LIVE_APPROVED'] != 'false'
        or api.get('EVALUATION_API_KEY') or api['EVIDENCE_MODE'] != 'offline'
        or api['NODE_ENV'] != 'production' or len(api['AUTH_JWT_SECRET']) < 32):
    sys.exit('Unsafe project, network or provider configuration.')
print('Checked private ports and offline settings for', config['name'])
if args.command == 'health':
    for name in ('postgres', 'livekit', 'transcription', 'backend', 'frontend', 'migrate', 'tls'):
        ids = subprocess.check_output(cmd + ['ps', '--all', '-q', name], env=env, text=True).split()
        if len(ids) != 1:
            sys.exit(f'Expected one {name} container in the staging project.')
        fields = '{{.State.Status}} {{.State.ExitCode}} {{.HostConfig.RestartPolicy.Name}} ' \
                 '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}'
        state, code, restart, health = subprocess.check_output(
            ['docker', 'inspect', '--format', fields, ids[0]], env=env, text=True).split()
        if name == 'migrate':
            if state != 'exited' or code != '0':
                sys.exit('Database migration failed or still running.')
        elif state != 'running' or restart != 'unless-stopped' or (name != 'tls' and health != 'healthy'):
            sys.exit(f'{name} is not ready or its restart policy is missing.')
        print(name, state, health if health != 'none' else '')
if args.command == 'up':
    models = root/'.local/parakeet'
    try:
        print('Verified', verify(models))
    except ValueError as error:
        sys.exit(str(error))
    for path in models.iterdir():
        path.chmod(0o644)
    models.chmod(0o755)
actions = {'up':['up','--build','-d','--wait','--wait-timeout','600'], 'status':['ps','-a'],
           'certificate':['cp','tls:/data/caddy/pki/authorities/local/root.crt',str(lab/'room-lab.crt')],
           'down':['down']}
if args.command in actions:
    subprocess.run(cmd+actions[args.command],env=env,check=True)
