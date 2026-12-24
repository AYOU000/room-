# Member 5 • Cybersecurity and DevOps

See [Member 5 integration results](MEMBER-5-INTEGRATION.md) for the merged build and [private laptop setup](TWO-LAPTOP-TEST.md) for the rehearsal. Earlier test counts are historical.

**Decision: hold public release.** The local core passed the functional and security checks listed in [the acceptance report](SECURITY-TEST-REPORT.md). Deployment-specific audio, provider and capacity gates remain. The evidence covers synthetic data only.

## Delivery map

| TEAM responsibility | Implementation and verification |
|---|---|
| Threat model, shared input and error patterns | [Threats](THREAT-MODEL.md), [integration guidance](SECURITY-PATTERNS.md), backend/src/security-*.ts |
| SEC-01–08 and feature review | [Control matrix](SECURITY-CONTROLS.md), [findings and retests](SECURITY-FINDINGS.md) |
| Private deployment, configuration and recovery | docker-compose.yml, both application Dockerfiles, .env.example, infra, [runbook](OPERATIONS.md) |
| Automated checks | .github/workflows/room.yml and backend/scripts/ci.sh |
| AT-09 and AT-10, independent AT-01–08 review | [Test record](SECURITY-TEST-REPORT.md) and [machine-readable evidence](security-evidence.json) |

## Short demonstration

1. On an isolated checkout, run the clean start in OPERATIONS.md. Show four healthy services and the successful one-shot migration with `docker compose ps -a`.
2. Run the backup and restore check. Show the count and the restricted role result. Keep credentials and the dump off screen.
3. Show the CI checks for exact token expiry, replay, forged inputs and cross-room denial. Run the browser and privacy tests from the acceptance report. The marker checks enforce both absence of private text and presence of a durable test control.
4. Present the measured latency sample with its scope. Review the remaining media, provider, browser and sustained load gates before any deployment decision.
