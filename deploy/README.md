# DigitalOcean testing environment

One Ubuntu 24.04 Droplet runs Nginx, Gunicorn, the activity worker, PostgreSQL 17 and a private Mailpit test inbox. Nginx serves the frontend and proxies `/api` on the same trusted HTTPS IP origin. The application container runs as a non-root user. Real mail goes through Brevo once its key is set (see below).

> Legacy testing only. Keep this workflow disabled. Its YAML still triggers on pushes to main and its reset input can destroy data. Use the [production plan](production/README.md) for the live app. The remaining notes are historical.

## Deployment pipeline

The testing workflow has separate deployment credentials and reset semantics. The public CleanForce pin no longer requires a key for API quality or Docker builds. The legacy testing workflow still references one.

Repository configuration:

- Variable `TEST_DEPLOY_HOST`: the public IP, used for SSH.
- Variable `TEST_DEPLOY_DOMAIN`: the public domain (`tool-tracker.app`), used for the app's links, Nginx, the certificate and the deployed checks.
- Secrets `CLEANFORCE_DEPLOY_KEY`, `TEST_DEPLOY_SSH_KEY`, `TEST_DEPLOY_KNOWN_HOSTS`, `TEST_REVIEW_PASSWORD`.
- The dedicated pipeline key has deployment administration privileges on this Droplet. Rotate it separately from the administrator key.

Workflow concurrency and a host lock serialize releases. The full commit tags/labels the image, and transferred files have SHA-256 checksums. The release script stops API/worker writes, applies migrations, verifies scoped constraints and starts the candidate services. Healthy services are promoted together with the frontend. `/__release` reports the running commit. Expect a short maintenance interval during deployments.

The deployed browser check uses real HTTPS, secure sessions, CSRF, SMTP-to-Mailpit, PostgreSQL, private photo bytes and the audit worker. It checks login, signup/invitation/reset and Chromium PWA eligibility. A dedicated account/company owns its test mutations; human review accounts can change without breaking CI's fixture. Physical phone capture/installation remains a device acceptance check.

## Email and sign-in providers

Both need the domain: Brevo mail from a free address such as Gmail fails DMARC and lands in spam or bounces, and Google will not accept a bare IP address as a sign-in return address.

**Domain.** `tool-tracker.app` is registered with Cloudflare, and its proxied A record points at the Droplet. SSL/TLS mode is Full (strict). Each release gets or renews a Let's Encrypt certificate for the domain (Cloudflare passes the port 80 challenge through), sets `NELSON_APP_URL` and `DJANGO_ALLOWED_HOSTS` from it, and redirects the bare IP to it. Nginx takes the visitor's address from `CF-Connecting-IP` only when the request comes from Cloudflare's published ranges. Customer subdomains will need a wildcard record and a Cloudflare Origin CA certificate for `*.tool-tracker.app`.

The deploy step pipes these to the host on stdin and writes `/srv/nelson/shared/integrations.env` (root-only), which overrides `app.env`. Leave one unset and its feature stays off; remove one and the next deploy clears it.

| Name                                              | Kind              | Value                                                   |
| ------------------------------------------------- | ----------------- | ------------------------------------------------------- |
| `BREVO_API_KEY`                                   | secret            | Brevo, SMTP & API, API keys                             |
| `MAIL_FROM`                                       | variable          | Optional; defaults to `Tool Tracker <noreply@<domain>>` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`       | variable / secret | Google Cloud OAuth client                               |
| `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` | variable / secret | Microsoft Entra app registration                        |
| `PROCORE_CLIENT_ID` / `PROCORE_CLIENT_SECRET`     | variable / secret | Procore Developer Portal, your app, Credentials tab     |
| `PROCORE_API_URL` / `PROCORE_LOGIN_URL`           | variable          | Optional; default to Procore production (see below)     |

Set them with `gh secret set NAME` and `gh variable set NAME` (each prompts for the value, keeping it out of shell history), then redeploy.

**Brevo.** Add and authenticate the domain under Senders, Domains & Dedicated IPs (it gives the SPF, DKIM and DMARC records). DigitalOcean blocks outbound SMTP, so the app uses Brevo's HTTPS API. Mail to reserved test domains such as `example.com` or `.test` still goes to Mailpit, so the deployed checks never bounce off the Brevo account.

**Procore.** One Procore app serves every company. In the [Procore Developer Portal](https://developers.procore.com), create an app, create a version with the Data Connector components User Level Authentication and Service Account Authentication (a Developer Managed Service Account), give the service account read-only access to the tools it needs, save, and promote the version to production. The production client ID and secret on the app's Credentials tab are `PROCORE_CLIENT_ID` and `PROCORE_CLIENT_SECRET`. To try it against the app's Developer Sandbox instead, use the sandbox credentials with `PROCORE_API_URL=https://sandbox.procore.com` and `PROCORE_LOGIN_URL=https://login-sandbox.procore.com`. Each customer then installs the app in their Procore company (Company Admin, App Management, Install App, Install Custom App, with the production installation key), chooses the projects it may see, and enters their Procore company ID (the number after `app.procore.com/` when they open their company) in Tool Tracker's Settings. Syncs log only company IDs and error codes.

**Google.** In Google Cloud, configure the OAuth consent screen (External; scopes `openid`, `email`, `profile`; publish it), then create an OAuth client of type Web application with redirect URI `https://<domain>/api/auth/providers/google/callback`.

**Microsoft** (Outlook, Hotmail and Microsoft 365 accounts). In Entra, register an app for accounts in any organizational directory and personal Microsoft accounts, with web redirect URI `https://<domain>/api/auth/providers/microsoft/callback`. Add a client secret (note its expiry). Under Token configuration add the optional ID token claims `email` and `xms_edov`: without `xms_edov`, work and school accounts are refused because their tenant has not proven it owns the address.

A provider never creates an account on its own. A new person still needs an invitation (the provider must confirm the invited address) or a signup code; an existing account is matched by its verified email and remembered by the provider's account ID.

## Persistent data and recovery

`/srv/nelson/shared/app.env` stores generated secrets with root-only access. PostgreSQL, photos and the test inbox persist under `shared/`, outside releases. Only SSH and web ports are public. PostgreSQL has no host port; API and inbox ports bind to loopback. Nginx overwrites forwarding headers and the API trusts only the fixed Docker gateway for the original client address.

Fingerprint-named frontend assets are retained in a shared directory so an older open tab can load its chunks after deployment. The current frontend and API use the same release.

Daily maintenance cleans expired tokens and unattached photos. Every 30 minutes `nelson-procore-sync.timer` syncs jobs for companies that entered a Procore company ID; release.sh installs it. This is a testing host, so deploys and maintenance keep no backups. DigitalOcean Droplet backups provide a separate whole-host recovery path; confirm the selected policy in DigitalOcean. Monitor disk usage before pruning old release bundles/images.

An application rollback is valid only when the previous image is compatible with the migrated schema. Otherwise restore the matching database/photo backup during maintenance. Do not blindly reverse migrations. Images, release files and pre-deploy backups are retained for recovery.

## Bootstrap and operations

Create the Droplet with an administrator SSH key. Copy `bootstrap.sh` and a separate pipeline public key to it, then run `sudo bash bootstrap.sh <public-ip> <pipeline-public-key-file>`. Bootstrap installs Docker/Compose, Nginx, the deployment account and Certbot, generates runtime secrets and obtains a short-lived IP certificate. Its renewal timer checks twice daily and reloads Nginx after renewal. Test renewal with `/opt/certbot/bin/certbot renew --dry-run`.

The first release seeds review scenarios using `NELSON_ENVIRONMENT=testing` and debug mode off. Later releases do not reseed. Seeder reruns preserve passwords, policies, edits and custody. Passwords are stored in the private local deployment credentials file and the host environment, never this repository or CI logs.

Host commands:

```sh
cd /srv/nelson
docker compose --env-file shared/app.env --env-file shared/release.env -f current/deploy/compose.yaml ps
docker compose --env-file shared/app.env --env-file shared/release.env -f current/deploy/compose.yaml logs --tail=100 api worker
bash current/deploy/backup.sh
systemctl list-timers 'nelson-*'
```

To start the testing server over, run "Deploy testing environment" by hand with "reset_database" ticked. It backs up the database and photos, empties both, reseeds the review data and verifies the release as usual.

New companies need a single-use signup code. On the host, `docker compose ... exec api python manage.py signup_codes create --count 5` prints random codes, and `--code <name>` issues one code you choose. Without SSH, set the `SIGNUP_CODE` repository secret, run the "Issue a named signup code" workflow, then delete the secret.

For test email, tunnel port 8025 through SSH (`ssh -N -L 127.0.0.1:8025:127.0.0.1:8025 <administrator>@<ip>`) and open `http://127.0.0.1:8025`. Account links point to the public HTTPS app. The private inbox does not deliver messages to real recipients.
