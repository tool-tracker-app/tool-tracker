# Tool Tracker production

**Automation is inactive.** The template outside the workflows directory cannot run.
The legacy testing workflow is disabled in GitHub. Its YAML still targets main, includes
a destructive reset and uses the old CleanForce key. Keep it disabled. Its hosts,
scripts, signup codes, fixtures and secrets are outside this release process.

## What to tell Codex

- “Fix the return-date bug, test it and ship it when main is green.”
- “Which commit is live? Check the last deployment and explain any failure.”
- “Retry current main after checking that the failed run left production healthy.”

Codex verifies the remote and current main, prepares a short-lived change, checks
migration compatibility, runs the relevant suite and follows the repository's
review rules. Report the exact commit, quality result, deployed image and origin
checks. A green build alone does not prove deployment. No Docker commands are
needed from the user. Until activation, Codex must use separately authorized
operator access for any requested release. Never paste keys or environment values
into a prompt, issue, artifact or log.

After activation a main push runs the reusable API quality gate, including the
PostgreSQL, browser and frontend suites. A manual dispatch defaults to validation
only. An authorized retry dispatches the same workflow on **current main** with
`release=true`, never a historical SHA. Failed or skipped builds cannot promote.
Check the app over public HTTPS as well as the host's local origin checks. If a
newer push overtook the release, verify the newest run. Don't cancel an active
migration or infer failure from a disconnected client.

## Current image checks

On pull requests, main pushes and manual API quality runs, the hosted runner
builds the exact checked-out commit after the quality suite passes. It verifies
the image revision, static files, fresh migrations, database constraints,
OpenAPI, API health and worker startup with an isolated PostgreSQL instance.
The check uses no deployment credentials and publishes no images or ports.
Codex can repeat the same checks locally with approved build inputs and a
local PostgreSQL 17 Alpine image.

```sh
bash deploy/production/tests/context.sh
sha=$(git rev-parse HEAD)
bash deploy/production/build-image.sh "$sha"
bash deploy/production/check-image.sh "$sha"
```

## Rehearse without production access

From the repository root, on a non-root account with Python 3.11+, local OpenSSH,
OpenSSL, curl, Docker Compose and the already prepared amd64 baseline
`tool-tracker:prod-local` and `postgres:17-alpine` images:

```sh
python3 -B deploy/production/tests/stage.py --local
# Optional second run after building tool-tracker:release-<full commit>.
python3 -B deploy/production/tests/stage.py --local "$(git rev-parse HEAD)"
```

The fixture uses a unique temporary Compose project, a private database volume,
synthetic media, disposable keys and loopback-only API, SSH and TLS listeners.
The SSH forced command runs as the test account. A shim verifies the sudo argument
vector and calls the release code with fixture paths, ports and tags. There is no
privileged receiver, live identity, Docker socket mount or production data.
The first run exercises rejection, contention, stale and conflicting runs, lost
worker, bad migration, successful promotion, a real additive migration followed
by forced TLS-origin failure, app/static recovery, restore into a second database
and media verification. The second run promotes the actual candidate and verifies
the resulting schema. Both leave the original tag alone. The fixture removes its
own containers, volume, temporary files and tags. It does not test production
sudo policy, Nginx, GitHub environment protections, public routing or live secrets.

## Activation checklist for Codex and the owner

1. Verify branch protection and review ownership for main, workflows, Dockerfile,
   deployment code, migrations and dependencies. Require green quality checks.
   Confirm legacy testing stays disabled. Keep the repository switch
   `PRODUCTION_ENABLED` absent or false. No production secret belongs at repository
   scope. The locked CleanForce commit uses public HTTPS. The optional unused
   workflow-call secret declaration is for the old caller only. Audit any other
   consumers before separately approving retirement of the unused key pair.
2. Rehearse on a disposable Linux host matching production. Confirm Python 3.11+,
   atomic directory exchange, noninteractive Compose, the single Compose file,
   persistent DB, shared /data/media bind mount, API on loopback 8001, trusted
   origin TLS using the existing Nginx certificate at /etc/nginx/tt-origin/origin.pem and worker startup log. Check all other writers, scheduled jobs and
   DB privileges. Prove a database and media restore on isolated storage. Require
   a verified independent backup, free space for the images, previous web tree,
   dump and media, disk alerts, a retention policy and an on-call recovery owner.
   Check the prior image can serve the migrated schema. Block incompatible,
   destructive or long-running migrations pending a separate maintenance plan.
3. **Obtain specific action-time approval** before creating a dedicated host
   account, restricted key, privileged receiver, sudo rule, environment secrets
   or any access changes. Name the host, repository, exact scripts and privileges.
   The proposed `prod-deploy` account has no Docker group access, no password
   login, no writable release/config files, no forwarding, PTY, user RC or
   unrestricted shell. Force the root-owned receiver.sh for the one restricted
   key. Permit only noninteractive execution of root-owned release.py installed
   as /usr/local/sbin/tool-tracker-release with environment reset and trusted
   PATH. Verify sudo policy, ownership, argument checks and forbidden commands
   on staging first. Do not allow general sudo, arbitrary scripts or key reuse.
   A key holder can still supply code with access to app data and secrets.
   Checksums and revision labels catch mistakes, not a malicious signer.
4. After separate approval, restrict the GitHub `production` environment to
   protected main. Store only its dedicated private key and independently verified
   host pin as `PRODUCTION_DEPLOY_SSH_KEY` and `PRODUCTION_DEPLOY_KNOWN_HOSTS`.
   Set `PRODUCTION_DEPLOY_HOST` there. No admin key in Actions. Keep runtime
   secrets, media and PostgreSQL on the server. Review and pin action revisions,
   test revocation and check workflow permissions before activation.
5. With permission to activate, promote the reviewed template to
   .github/workflows/production.yml with the switch still off. Run validation,
   then verify a supervised release of current green main before relying on
   automatic pushes. Confirm the workflow's run numbers advance beyond the host
   ledger. A workflow rename or replacement may reset numbering. Never erase the
   high-water mark to permit an old run. Disable automatic dispatch by switching
   the repository variable off and disabling the workflow. Check for in-flight
   work before revoking its key or removing its sudo rule.

## Release and recovery contract

The only accepted request is `deploy <40 lowercase hex SHA> <positive run> <64 hex SHA256>`
with a single gzip-compressed Docker save on stdin. The host uses its existing
/srv/tool-tracker-prod/compose.yaml and environment. It locks the project, checks
the durable sequence, live image IDs, database and media settings, origin bytes,
upload digest, image metadata, revision and frontend. Stale runs are refused even
after a failed upload. Same-run retries require the same SHA. The final GitHub
head check narrows the race with new pushes. A newer commit can still land during
transfer. Releases serialize and the later run must finish before claiming it live.

There is a maintenance interval. Only API and worker stop for the database dump
and media archive. The script parses the dump catalog and full SQL stream and compares the media archive against the bind mount, records
checksums, migrates, recreates only those services, checks both image IDs,
restart counts, worker startup and DB-backed health, then atomically exchanges
the web directories and compares the origin index and an asset over TLS. It keeps
old chunks for open tabs. A startup message cannot prove processing of all future
jobs. Observe worker errors and the public site after release.

Inspect .deployment-sequence and root-only backups/<stamp>/release.log locally.
Only a set with complete.json and matching checksums is a backup candidate.
A catalog check alone is not proof of restore. Keep the previous image tagged
`tool-tracker:previous-<stamp>` and /var/www/.tt-swap-<stamp> until recovery is
verified. After a rollback the swap directory contains the failed frontend.
Monitor storage and rotate reviewed recovery sets separately. This script never
prunes data or ships backups off host.

**Database migrations are never automatically reversed.** Application rollback
is best effort and assumes schema compatibility. A failed migration can leave
partial changes. A timeout, crash, failed rollback, `switching` or `review` state
requires inspection before retry. Stop automation, check outstanding migration
processes, actual schema, tag, live containers, frontend and backup. Prefer a
compatible forward fix. With separate approval for destructive recovery, stop
all writers, preserve current state, restore a matched verified DB and media set
into separate storage, validate roles, integrity, health and uploads, then switch
under maintenance. A restore may discard subsequent writes. Never run testing
reset, recreate the DB service, replace root-only env files or blindly reverse
migrations. Record the verified outcome and preserve the run floor before resuming.
