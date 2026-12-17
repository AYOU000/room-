"""Exercise clean, scoring-only and history-only deploys on disposable PostgreSQL."""
from pathlib import Path
import os
import secrets
import subprocess

backend = Path(__file__).resolve().parents[1]
migrations = backend / 'prisma/migrations'
prisma = backend / 'node_modules/.bin/prisma'
image = 'postgres:16-alpine@sha256:0cefaabd882e42bcb2a2f3dc56d3ce4770560ba62fd7f197f1a2e008fd5731ab'
password = secrets.token_hex(24)


def run(*args, data=None, env=None):
    return subprocess.check_output(args, input=data, text=True, cwd=backend, env=env).strip()


container = run('docker', 'run', '-d', '--tmpfs', '/var/lib/postgresql/data',
                '-e', 'POSTGRES_PASSWORD', '-p', '127.0.0.1::5432', image,
                env={**os.environ, 'POSTGRES_PASSWORD': password})
try:
    run('docker', 'exec', container, 'sh', '-c', 'until pg_isready -h 127.0.0.1 -U postgres; do sleep 1; done')
    address = run('docker', 'port', container, '5432')

    for lineage in ['clean', 'scoring', 'history']:
        run('docker', 'exec', container, 'createdb', '-U', 'postgres', lineage)
        env = {**os.environ, 'DATABASE_URL': f'postgresql://postgres:{password}@{address}/{lineage}'}

        def sql(statement):
            return run('docker', 'exec', '-i', container, 'psql', '-XAtq', '-v', 'ON_ERROR_STOP=1',
                       '-U', 'postgres', '-d', lineage, data=statement)

        if lineage != 'clean':
            for path in sorted(migrations.glob('*/migration.sql')):
                name = path.parent.name
                if name.startswith('202612') and not (
                    (lineage == 'scoring' and name == '20261204120000_evaluation') or
                    (lineage == 'history' and name in ('20261206120000_auth_sessions',
                     '20261206230000_evaluations_and_results','20261207030000_add_user_avatar'))):
                    continue
                sql(path.read_text(encoding='utf-8-sig'))
                run(prisma, 'migrate', 'resolve', '--applied', name, env=env)
            ids = [f'00000000-0000-4000-8000-{i:012d}' for i in range(1,9)]
            user, room, session, member, evaluation, score, claim, source = ids
            sql(f"""
                INSERT INTO users (id) VALUES ('{user}');
                INSERT INTO rooms (id,"creatorId",title,"inviteCodeHash","inviteExpiresAt","durationSeconds","updatedAt")
                  VALUES ('{room}','{user}','Legacy fixture','unique',now(),120,now());
                INSERT INTO debate_sessions (id,"roomId","topicSnapshot","durationSeconds",state,"evaluationStatus")
                  VALUES ('{session}','{room}','Legacy fixture',120,'ENDED','COMPLETED');
                INSERT INTO debate_participants (id,"sessionId","userId",slot) VALUES ('{member}','{session}','{user}',1);
                INSERT INTO evaluations (id,"sessionId","modelId","rubricVersion",status,"evaluatedAt")
                  VALUES ('{evaluation}','{session}','fixture','v0.1','COMPLETED',now());
            """)
            if lineage == 'history':
                sql(f"""
                    UPDATE users SET "displayName"='Legacy', "avatarUrl"='avatar', "passwordHash"='synthetic' WHERE id='{user}';
                    INSERT INTO refresh_tokens ("userId","tokenHash","familyId","expiresAt") VALUES ('{user}','fixture','{user}',now());
                    INSERT INTO participant_results (id,"evaluationId","participantId","subscore1","subscore2","subscore3","subscore4","totalScore",feedback)
                      VALUES ('{score}','{evaluation}','{member}',1,2,3,4,10,repeat('L',600));
                    INSERT INTO claim_checks (id,"evaluationId","participantId","claimParaphrase",verdict)
                      VALUES ('{claim}','{evaluation}','{member}','Historical paraphrase','legacy');
                    INSERT INTO claim_sources (id,"claimCheckId",title,"citationNote") VALUES ('{source}','{claim}','Old source','Old note');
                """)
                tables = ['users','refresh_tokens','debate_participants','participant_results','claim_checks','claim_sources','evaluations']
                # Compare all pre-upgrade columns, excluding only newly added columns.
                def contents():
                    return [sql(f"SELECT (to_jsonb(t) - ARRAY['guarded','evidenceMode','failureCode','accessedAt'])::text FROM {t} t ORDER BY id")
                            for t in tables]
                before = contents()
            else:
                sql(f"""INSERT INTO participant_results VALUES ('{evaluation}','{user}',1,2,3,4,10,'State the main claim more clearly.');""")
        run('npm','run','db:deploy',env=env)
        run('npm','run','db:deploy',env=env)
        applied = sql('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name')
        assert applied.splitlines() == sorted(path.parent.name for path in migrations.glob('*/migration.sql'))
        if lineage == 'history':
            assert contents() == before
            assert sql('SELECT guarded FROM evaluations') == 'f'
        if lineage == 'scoring':
            assert sql(f"""SELECT guarded, "participantId", "userId", "subscore1","subscore2","subscore3","subscore4","totalScore",feedback
                       FROM participant_results r JOIN evaluations e ON e.id=r."evaluationId"
                       JOIN debate_participants p ON p.id=r."participantId" WHERE e.id='{evaluation}'""") == (
                           f't|{member}|{user}|1|2|3|4|10|State the main claim more clearly.')
        print(f'PASS {lineage}: deploy, data checks and repeat deploy', flush=True)
finally:
    run('docker', 'rm', '-f', container)
