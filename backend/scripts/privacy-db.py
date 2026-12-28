"""AT-06: run real persistence tests against a disposable PostgreSQL volume."""
import os
from pathlib import Path
import secrets
import subprocess
import time

backend = Path(__file__).resolve().parents[1]
image = 'postgres:16-alpine@sha256:0cefaabd882e42bcb2a2f3dc56d3ce4770560ba62fd7f197f1a2e008fd5731ab'
database = 'room_week4_test'
password = secrets.token_hex(24)
markers = [secrets.token_hex(24) for _ in range(2)]


def run(*args, env=None):
    return subprocess.check_output(args, cwd=backend, env=env)


container = run('docker', 'run', '--rm', '-d', '-p', '127.0.0.1::5432',
                '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=' + database, image,
                'postgres', '-c', 'log_error_verbosity=terse', '-c', 'log_min_error_statement=panic',
                '-c', 'log_parameter_max_length_on_error=0',
                env={**os.environ, 'POSTGRES_PASSWORD': password}).decode().strip()
try:
    execute = ['docker', 'exec', container]
    for _ in range(60):
        if not subprocess.call([*execute, 'pg_isready', '-q', '-h', '127.0.0.1', '-U', 'postgres']):
            break
        time.sleep(1)
    else:
        raise RuntimeError('PostgreSQL startup timeout')
    address = run('docker', 'port', container, '5432').decode().strip()
    env = dict(os.environ, DATABASE_URL=f'postgresql://postgres:{password}@{address}/{database}',
               EVALUATION_TEST_MARKER=markers[0], EVALUATION_TEST_PROMPT_MARKER=markers[1])
    run('npm', 'run', 'db:deploy', env=env)
    result = run('npm', 'run', 'test:evaluation-db', env=env)
    print(next(line.strip() for line in result.decode().splitlines() if 'Tests ' in line))
    run(*execute, 'psql', '-U', 'postgres', '-d', database, '-c', 'CHECKPOINT')
    dump = run(*execute, 'pg_dump', '-U', 'postgres', database)
    control = b'Library funding'
    if control not in dump:
        raise RuntimeError('Missing durable test fixture')
    logs = subprocess.check_output(
        ['docker', 'logs', container], stderr=subprocess.STDOUT)
    if any(m.encode() in dump + logs + result for m in markers):
        raise RuntimeError('Private marker in dump, database logs or test output')
    if b'Failing row contains' in logs or b'STATEMENT:' in logs:
        raise RuntimeError('Failed row or SQL details appeared in database logs')
    # Read the small synthetic volume into memory only. Check a known durable
    # value so an empty archive cannot pass. No database files leave the host.
    archive = run(*execute, 'tar', 'cf', '-', '-C', '/var/lib/postgresql/data', 'base', 'pg_wal')
    if control not in archive or any(m.encode() in archive for m in markers):
        raise RuntimeError('PostgreSQL data/WAL marker or control check failed')
    print('PASS: synthetic transcript and prompt absent from SQL dump, logs, test output, data files and WAL.')
finally:
    run('docker', 'stop', '-t', '10', container)
