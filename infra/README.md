# Bringing TurboBid up on AWS

Every manual step, in order (spec 011, I-3). Terraform in this folder creates the AWS resources; `deploy/` holds what runs on the instance; `.github/workflows/deploy.yml` deploys every merge to `main`.

```mermaid
flowchart LR
    TF[1. terraform apply<br/>this folder] --> SSM[2. set the secrets<br/>SSM /turbobid/]
    SSM --> BS[3. bootstrap the instance<br/>deploy/bootstrap.sh]
    BS --> GH[4. GitHub secrets<br/>EC2_HOST, EC2_SSH_KEY]
    GH --> D[5. first deploy]
    D --> J[6. one-off jobs<br/>J-1, J-3, J-4]
```

Nothing account-specific is ever written in this repository, which is public: the instance id, role name, addresses and email go in `terraform.tfvars` (not committed), the secrets in SSM, the deploy target in GitHub secrets.

## 0. Before you start

- The course staff have said the RAGFlow instance may be used for TurboBid. Until then, stop here.
- On your machine: Terraform 1.7 or newer, the AWS CLI signed in as your course user (region `us-east-1`), the GitHub CLI, an SSH client.
- Reading the account is free. Steps 1 and 3 create billed resources (an Elastic IP, a queue, a topic, a bucket, Bedrock calls later): Tomer's yes comes first.

## 1. Create the resources

```bash
cd infra
cp terraform.tfvars.example terraform.tfvars
```

Fill in `terraform.tfvars`, reading the values from the account:

| Variable | Where to find it |
|---|---|
| `instance_id` | EC2 console, the RAGFlow instance |
| `instance_role_name` | The IAM role on that instance (instance details, "IAM Role") |
| `ssh_allowed_cidrs` | `["0.0.0.0/0"]`, so the deploy can connect (see "SSH from the deploy" below) |
| `product_model_id` | The Claude Sonnet 5.5 id the account accepts: with a `us.` prefix when it must go through the cross-region inference profile |
| `judge_model_id`, `domain_name`, `budget_alert_email` | Optional; leave out until known |

```bash
terraform init
terraform plan     # read it: only additions, and nothing named after another project
terraform apply
terraform apply    # a second run must report "No changes" (AC-6)
terraform output   # site_address is the Elastic IP
```

What it creates: an Elastic IP associated with the instance; a security group (80 and 443 from anywhere, 22 from `ssh_allowed_cidrs`) added next to the groups the instance already has; one private bucket; the events queue with its dead-letter queue (3 receives); the notifications topic; the scheduler group, its role and the two nightly schedules (`registry.sync` at 02:00, `badges.reevaluate` at 04:00, Israel time); one policy attached to the existing instance role; the SSM parameters under `/turbobid/`; the budget, if an email is set. It never creates, changes or removes the instance, the instance's existing groups, or any policy already on its role.

The state file stays on your machine (`terraform.tfstate`, ignored by git). After a refresh it holds the secret values read back from SSM: keep it private and never commit it.

### SSH from the deploy

The deploy workflow connects over SSH from GitHub's hosted runners, which have no fixed address, so port 22 is open to all: set `ssh_allowed_cidrs = ["0.0.0.0/0"]` (decided, spec 011 U-11). That is safe only with key-only login. Password login must stay off on the instance (`PasswordAuthentication no`, Ubuntu's EC2 default); the bootstrap checks it and stops if it is on.

## 2. Set the secrets

Terraform created each secret parameter with the placeholder `set-by-hand`. A deploy stops while `SESSION_SECRET`, `ADDRESS_HASH_SALT` or a database password still holds it. Generate the values on your machine, so they never appear in a file:

```bash
new_secret() { python3 -c "import secrets; print(secrets.token_urlsafe(48))"; }
for name in SESSION_SECRET ADDRESS_HASH_SALT LISTING_DATABASE_PASSWORD AGENT_DATABASE_PASSWORD EVAL_USER_PASSWORD; do
  aws ssm put-parameter --region us-east-1 --name "/turbobid/$name" \
    --type SecureString --overwrite --value "$(new_secret)" > /dev/null
done
```

The Langfuse keys come from the Langfuse cloud project (Settings, API keys). Paste each one when asked:

```bash
for name in LANGFUSE_PUBLIC_KEY LANGFUSE_SECRET_KEY; do
  read -rsp "$name: " value; echo
  aws ssm put-parameter --region us-east-1 --name "/turbobid/$name" \
    --type SecureString --overwrite --value "$value" > /dev/null
done
```

Until they are set, tracing is off and everything else works. A Langfuse project in the US region also needs `LANGFUSE_HOST=https://us.cloud.langfuse.com` in `deploy/settings.env` (a commit).

## 3. Bootstrap the instance

SSH in with the instance's own key, from an allowed address, as `ubuntu`. Anything still listening on ports 80 or 443 (the RAGFlow containers) must be stopped first; the bootstrap refuses to start otherwise. It also refuses with less than 40 GB free on `/`, or while SSH accepts passwords.

```bash
git clone https://github.com/<owner>/TurboBid.git ~/turbobid
sudo ~/turbobid/deploy/bootstrap.sh
```

It installs Postgres 16 with pgvector (listening on localhost only), Caddy, Node.js 22, uv and the AWS CLI; creates the `turbobid` user, `/opt/turbobid/releases`, `/etc/turbobid` and `/var/lib/turbobid/registry`; creates the database `turbobid`, the roles `turbobid_listing` and `turbobid_agent` with the passwords from SSM, and the `vector` and `pg_trgm` extensions; installs the units, the proxy configuration and the nightly backup timer. It is safe to run again, and running it again is how a changed database password reaches Postgres.

## 4. Add the GitHub secrets

Make a key pair used only by the deploy, let it in on the instance, and give the private half to GitHub:

```bash
ssh-keygen -t ed25519 -N "" -C turbobid-deploy -f turbobid-deploy
ssh ubuntu@<site_address> "cat >> ~/.ssh/authorized_keys" < turbobid-deploy.pub
gh secret set EC2_HOST --body "<site_address>"
gh secret set EC2_SSH_KEY < turbobid-deploy
rm turbobid-deploy
```

Until both secrets exist, every Deploy run ends skipped with a notice, not failed (U-8).

## 5. First deploy

Re-run the latest Deploy workflow on `main` (Actions, Deploy, "Re-run all jobs"), or merge anything to `main`. Each deploy fetches the commit into a new release directory, installs the Python dependencies, builds the web app, writes `/etc/turbobid/turbobid.env` from `deploy/settings.env` and the SSM parameters, runs each service's migrations, switches `/opt/turbobid/current`, restarts the units and checks every health route for up to 60 seconds. If anything fails, `current` goes back to the previous release, its units restart, and the run fails with the step and the unit's last log lines. The last three releases are kept.

The same deploy by hand, from a checkout of the commit on your machine:

```bash
ssh ubuntu@<site_address> \
  "sudo TURBOBID_REPO_URL=https://github.com/<owner>/TurboBid.git bash -s -- $(git rev-parse HEAD)" \
  < deploy/deploy.sh
```

Check it from outside (AC-7, AC-8):

```bash
curl -i http://<site_address>/api/listing/healthz                 # 200
curl -i http://<site_address>/internal/v1/listings/due            # 404
nc -zv -w 3 <site_address> 5432; nc -zv -w 3 <site_address> 8001 # both refused or timed out
```

## 6. One-off jobs

Each runs on the instance and is safe to run again.

**Run a command with the services' settings.** The environment file is readable only by `turbobid`; this wrapper loads it, with the database role of the named service:

```bash
sudo -u turbobid /opt/turbobid/current/deploy/with_environment.sh <listing|agent|worker> <command>
```

**J-1, the first full registry load** (spec 014). Starts the load in listing-service and polls until it ends, then prints the result:

```bash
run_id=$(curl -fsS -X POST http://127.0.0.1:8001/internal/v1/registry/load \
  | python3 -c 'import json, sys; print(json.load(sys.stdin)["run_id"])')
while curl -fsS "http://127.0.0.1:8001/internal/v1/registry/load/$run_id" | grep -q '"status":"running"'; do
  sleep 60
done
curl -fsS "http://127.0.0.1:8001/internal/v1/registry/load/$run_id" | python3 -m json.tool
```

Right after it, check 014's AC-18 (the access check `services/listing/scripts/check_registry_access.py` through the wrapper above; duration, row counts per dataset, and `sudo -u postgres psql -c "select pg_size_pretty(pg_database_size('turbobid'))"`) and AC-19 (a real plate through the public route answers in under 300 ms; never write the plate down):

```bash
curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' http://<site_address>/api/listing/registry/plates/<plate>
```

**J-3, the Bedrock smoke script** (spec 006b). Costs model calls: Tomer's yes first. The folder holds real documents and stays on the instance:

```bash
sudo -u turbobid /opt/turbobid/current/deploy/with_environment.sh agent \
  /opt/turbobid/current/.venv/bin/python -m agent.read_folder <folder>
```

**J-4, the seed listings.** There is no seed script yet; its command goes here when it exists.

**J-5, the evaluation run** (spec 013). Runs the labelled sets in `eval/sets/` against the services on this instance and writes `eval/results/` and, for a full run with the judge, `docs/evaluation.md`. Without `--yes` it only prints the number of model calls and the estimated cost; with it, it costs Bedrock calls: Tomer's yes first. Name the sets to run (default all three), `--partial` while the sets are still being filled, `--label` for the results file name. The judge runs once `judge_model_id` is set in `terraform.tfvars` and applied; the runner signs up its user (`EVAL_USER_EMAIL`, password `EVAL_USER_PASSWORD` from step 2) on its first run:

```bash
sudo -u turbobid bash -c 'cd /opt/turbobid/current && deploy/with_environment.sh eval .venv/bin/python -m eval run --label first'
```

Copy the results file (and the report) back to a checkout and commit them in a PR.

## Backups and restore

A timer dumps the database every night at 05:00 Israel time to `s3://<files_bucket>/backups/` and keeps the newest seven dumps (H-6). The registry's data is left out (its tables are dumped empty): it reloads from data.gov.il. Run one now with `sudo systemctl start turbobid-backup.service`; read its output with `journalctl -u turbobid-backup`.

To restore (AC-13), stop the services, drop the database, let the bootstrap create it again empty, restore, start the services, and reload the registry (J-1):

```bash
sudo systemctl stop listing-api listing-relay agent-api worker web
sudo -u postgres dropdb turbobid
sudo ~/turbobid/deploy/bootstrap.sh
```

The restore itself is one command:

```bash
aws s3 cp s3://<files_bucket>/backups/<dump name> - | sudo -u postgres pg_restore --dbname=turbobid
```

```bash
sudo systemctl start listing-api listing-relay agent-api worker web
```

## A domain name and HTTPS

Point the domain's A record at `site_address`, set `domain_name` in `terraform.tfvars`, run `terraform apply`, then deploy (or re-run the last Deploy). Caddy then gets and renews a certificate by itself (U-10). Once HTTPS works, set `COOKIE_SECURE=true` in `deploy/settings.env` (a commit) so the session cookie is sent over HTTPS only.

## Destroying and re-creating

`terraform destroy` removes everything this folder created and leaves the instance and its own role and groups. It stops at the bucket while it holds files: empty it first, after keeping a backup if the data matters. Re-creating is steps 1 to 5 again (step 3 on a fresh instance only).
