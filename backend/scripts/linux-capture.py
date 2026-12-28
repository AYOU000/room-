"""Private Linux native capture rehearsal. No API, Docker network or service credentials."""
import argparse
from contextlib import ExitStack
import http.client
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import threading

from parakeet_models import ROOT, verify

HOST = '127.0.0.1'
WORKLOADS = {'simultaneous': ['finish-muted'], 'alternating': ['automatic-disconnect', '--soak']}


def accepted(result):
    """A clean process exit or a transport-only pass cannot qualify a capture."""
    transport = result['transport']
    speakers = result['speakers']
    return (all(result[key] is True for key in ('realASR', 'captureComplete', 'frozen', 'eligible',
                                                'withinSrsDrainLimit', 'acceptancePassed', 'transportPassed'))
            and result['reasons'] == [] and 0 <= result['endToFreezeMs'] <= 5000
            and transport['pendingJobs'] == 0 and transport['timedOut'] == []
            and [s['slot'] for s in speakers] == [1, 2]
            and all(s['finalWords'] >= 50 for s in speakers))


def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def launch(stack, command, env, port, endpoint):
    proc = subprocess.Popen(command, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    stack.callback(stop, proc)
    for _ in range(120):
        if proc.poll() is not None:
            break
        conn = http.client.HTTPConnection(HOST, port, timeout=1)
        try:
            conn.request('GET', endpoint)
            if conn.getresponse().status == 200 and proc.poll() is None:
                return
        except OSError:
            pass
        finally:
            conn.close()
        time.sleep(.5)
    raise SystemExit(f'Local service on {port} failed startup or health check.')


def run(name, pcm, env):
    wall, start = time.time_ns(), time.monotonic_ns()
    proc = subprocess.Popen(['node', '--import', 'tsx', 'scripts/capture-mute-native.cjs',
                             *WORKLOADS[name], '--asr', '--require-eligible'],
                            cwd=ROOT/'backend', env=env, stdin=subprocess.PIPE,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    drift = 0
    done = threading.Event()

    def monitor():
        nonlocal drift
        while not done.wait(.5):
            elapsed = time.monotonic_ns() - start
            drift = max(drift, abs(time.time_ns() - wall - elapsed))

    clock = threading.Thread(target=monitor)
    clock.start()
    try:
        out, _ = proc.communicate(input=pcm, timeout=270)
    except subprocess.TimeoutExpired:
        print(name, 'timeout', flush=True)
        return False
    finally:
        done.set()
        clock.join()
        stop(proc)
    for line in out.splitlines():
        if not line.startswith(b'{"event":"capture.native.mute",'):
            continue
        result = json.loads(line)
        ok = proc.returncode == 0 and drift <= 1_000_000_000 and accepted(result)
        # Never forward raw stdout, room identifiers, audio or transcript data.
        print(json.dumps(dict(workload=name, passed=ok, maxClockDriftMs=round(drift/1e6, 2),
                              finalWords=[s['finalWords'] for s in result['speakers']],
                              **{k: result[k] for k in ('captureComplete','eligible','frozen',
                                                        'endToFreezeMs','segmentCount','reasons')})), flush=True)
        return ok
    print(name, 'failed without final diagnostics', flush=True)
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--livekit', default='livekit-server')
    parser.add_argument('--models', type=Path, default=ROOT/'.local/parakeet')
    parser.add_argument('--repeat', type=int, default=2)
    args = parser.parse_args()
    if args.repeat < 1:
        parser.error('Run at least one pair.')
    print('Verified', verify(args.models), flush=True)
    for port, kind in [(19880, socket.SOCK_STREAM), (19881, socket.SOCK_STREAM),
                       (19882, socket.SOCK_DGRAM), (18726, socket.SOCK_STREAM)]:
        with socket.socket(socket.AF_INET, kind) as sock:
            sock.bind((HOST, port))
    env = dict(PATH=os.environ['PATH'], HOME=os.environ['HOME'], NO_PROXY=HOST+',localhost',
               PYTHONDONTWRITEBYTECODE='1')
    pcm = subprocess.check_output([sys.executable, ROOT/'infra/capture_acceptance.py', '--export'],
                                  env=env, timeout=30)
    key, secret = secrets.token_hex(16), secrets.token_hex(32)
    with ExitStack() as stack:
        (ROOT/'.local').mkdir(mode=0o700, exist_ok=True)
        folder = stack.enter_context(tempfile.TemporaryDirectory(dir=ROOT/'.local'))
        config = Path(folder)/'livekit.yaml'
        config.write_text(f"""port: 19880
log_level: warn
rtc:
  tcp_port: 19881
  udp_port: 19882
  node_ip: 127.0.0.1
  enable_loopback_candidate: true
  use_external_ip: false
keys:
  {key}: {secret}
""")
        launch(stack, [args.livekit, '--config', config, '--bind', HOST], env, 19880, '/')
        launch(stack, [sys.executable, ROOT/'infra/parakeet_server.py'],
               dict(env, HOST=HOST, ROOM_ASR_PORT='18726', MODEL_DIR=str(args.models.resolve()),
                    ASR_THREADS='1', ASR_WORKERS='2', OMP_NUM_THREADS='1', OPENBLAS_NUM_THREADS='1'),
               18726, '/health')
        client = dict(env, LIVEKIT_INTERNAL_URL='http://127.0.0.1:19880', LIVEKIT_API_KEY=key,
                      LIVEKIT_API_SECRET=secret, WHISPERLIVEKIT_URL='ws://127.0.0.1:18726',
                      EVALUATION_APPROVED='false', EVIDENCE_LIVE_APPROVED='false', EVIDENCE_MODE='offline')
        passed = True
        for i in range(args.repeat):
            print('Pair', i+1, flush=True)
            for name in WORKLOADS:
                passed &= run(name, pcm, client)
        return 0 if passed else 1


if __name__ == '__main__':
    sys.exit(main())
