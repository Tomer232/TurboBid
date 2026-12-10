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

Nothing account-specific is ever written in this repository, which is public: the key pair's name, addresses and email go in `terraform.tfvars` (not committed), the secrets in SSM, the deploy target in GitHub secrets.

## 0. Before you start

- On your machine: Terraform 1.7 or newer, the AWS CLI signed in as your course user (region `us-east-1`), the GitHub CLI, an SSH client.
- A key pair in the account (EC2, Key pairs, region `us-east-1`) whose private key you hold. Create one in the console if you have none; Terraform only names it.
- Reading the account is free. Step 1 creates billed resources (the instance, its disk, an Elastic IP, a queue, a topic, a bucket; Bedrock calls come later): Tomer's yes comes first, with the cost below.

## 1. Create the resources

```bash
cd infra
cp terraform.tfvars.example terraform.tfvars
```

Fill in `terraform.tfvars`, reading the values from the account:

| Variable | Where to find it |
|---|---|
| `ssh_key_name` | The name of your key pair (EC2, Key pairs) |
| `ssh_allowed_cidrs` | `["0.0.0.0/0"]`, so the deploy can connect (see "SSH from the deploy" below) |
| `product_model_id` | The Claude Sonnet 5.5 id the account accepts: with a `us.` prefix when it must go through the cross-region inference profile |
| `translation_model_id` | Optional. The model that translates buyer questions and seller replies (spec 040 TR-4), written to `TRANSLATION_MODEL_ID`. Default `us.anthropic.claude-haiku-5-5`, Claude Haiku 5.5. Empty: the product model translates and no permission is added |
| `owner` | Optional: your name, for the instance's `Owner` tag, as the class tags its instances. Empty: no tag |
| `instance_type`, `root_volume_gb`, `availability_zone` | Optional; the defaults are `t3.xlarge`, 50 GB and `us-east-1a` (the default VPC's subnet there) |
| `judge_model_id`, `judge_backup_model_ids` | The evaluation judge (spec 013, ADR 005): `us.anthropic.claude-sonnet-5-5`, then `["us.amazon.nova-pro-v1:0", "us.amazon.nova-2-lite-v1:0"]`, tried in that order. The judge may be the product model; each model is allowed once. Leave both out and the judge does not run |
| `domain_name`, `budget_alert_email` | Optional; leave out until known |

```bash
terraform init
terraform plan     # read it: only additions, and nothing named after another project
terraform apply
terraform apply    # a second run must report "No changes" (AC-6)
terraform output   # site_address is the Elastic IP, instance_id the instance
```

What it creates: TurboBid's own instance (Ubuntu Server 24.04 LTS, the current Canonical image for x86-64, `instance_type`, an encrypted gp3 root volume of `root_volume_gb`, in the default VPC's subnet in `availability_zone`, logging in with `ssh_key_name`, instance metadata with session tokens only); its own role, trusted by EC2 only, with one TurboBid policy and nothing else, and the instance profile that gives the instance that role; its own security group (80 and 443 from anywhere, 22 from `ssh_allowed_cidrs`), the instance's only group; an Elastic IP associated with the instance; one private bucket; the events queue with its dead-letter queue (3 receives); the notifications topic; the scheduler group, its role and the two nightly schedules (`registry.sync` at 02:00, `badges.reevaluate` at 04:00, Israel time); the SSM parameters under `/turbobid/`; the budget, if an email is set. It reads nothing of any other project in the account. When Canonical publishes a newer image, `terraform plan` still reports no change: the instance, with the database on its disk, is only replaced on purpose.

What it costs (us-east-1, on demand): the `t3.xlarge` about $0.17 an hour while running, about $4 a day; the 50 GB disk about $4 a month and the Elastic IP about $3.60 a month, and both are paid while the instance is stopped too. Stop the instance when it is not in use (`aws ec2 stop-instances --instance-ids <instance_id>`) and start it again before a demo.

The state file stays on your machine (`terraform.tfstate`, ignored by git). After a refresh it holds the secret values read back from SSM: keep it private and never commit it.

### SSH from the deploy

The deploy workflow connects over SSH from GitHub's hosted runners, which have no fixed address, so port 22 is open to all: set `ssh_allowed_cidrs = ["0.0.0.0/0"]` (decided, spec 011 U-11). That is safe only with key-only login. Password login must stay off on the instance (`PasswordAuthentication no`, Ubuntu's EC2 default); the bootstrap checks it and stops if it is on.

## 2. Set the secrets

Terraform created each secret parameter with the placeholder `set-by-hand`. A deploy stops while `SESSION_SECRET`, `ADDRESS_HASH_SALT` or a database password still holds it. Generate the values on your machine, so they never appear in a file. In Git Bash on Windows, run `export MSYS_NO_PATHCONV=1` first, or Git Bash rewrites the `/turbobid/...` names into Windows paths and the commands fail:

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

SSH in with the private key of the key pair named in `ssh_key_name`, as `ubuntu`. The bootstrap refuses to start while anything else listens on ports 80 or 443, with less than 40 GB free on `/`, or while SSH accepts passwords.

```bash
ssh -i <path to that private key> ubuntu@<site_address>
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
base_url='https://<domain_name>'  # Without a domain, use 'http://<site_address>'.
curl -i "$base_url/api/listing/healthz"                          # 200
curl -i "$base_url/internal/v1/listings/due"                     # 404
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

Right after it, check 014's AC-18 (the access check `services/listing/scripts/check_registry_access.py` through the wrapper above; duration, row counts per dataset, and `sudo -u postgres psql -c "select pg_size_pretty(pg_database_size('turbobid'))"`) and AC-19 (a real plate through the public route answers in under 300 ms; never write the plate down). For the external timing check, use the `base_url` from step 5.

```bash
curl -s -o /dev/null -w '%{http_code} %{time_total}s\n' "$base_url/api/listing/registry/plates/<plate>"
```

**J-3, the Bedrock smoke script** (spec 006b). Costs model calls: Tomer's yes first. The folder holds real documents and stays on the instance:

```bash
sudo -u turbobid /opt/turbobid/current/deploy/with_environment.sh agent \
  /opt/turbobid/current/.venv/bin/python -m agent.read_folder <folder>
```

**J-4, the seed listings.** There is no seed script yet; its command goes here when it exists.

**J-5, the evaluation run** (spec 013). Runs the labelled sets in `eval/sets/` against the services on this instance and writes `eval/results/` and, for a full run with the judge, `docs/evaluation.md`. Without `--yes` it prints the number of model calls, the estimated cost and the expected duration for answer pacing. Get Tomer's approval before using `--yes` to make Bedrock calls. Name the sets to run (default all three), use `--partial` while the sets are still being filled, and set `--label` for the results file name. The judge runs once `judge_model_id` is set in `terraform.tfvars` and applied, with `judge_backup_model_ids` as its backups (written to `JUDGE_BACKUP_MODEL_IDS`). A model id that is neither Claude nor Amazon Nova stops the runner before any call. The runner signs up its user (`EVAL_USER_EMAIL`, password `EVAL_USER_PASSWORD` from step 2) on its first run.

```bash
sudo -u turbobid bash -c 'cd /opt/turbobid/current && deploy/with_environment.sh eval .venv/bin/python -m eval run --label first'
```

Copy the results file (and the report) back to a checkout and commit them in a PR.

After Tomer gives his hand verdicts and while the listings are live, run cleanup with the path to that run's results file. Cleanup signs in as the evaluation user, removes its recorded questions, prints the removal count and any failures, and exits non-zero on a failure. It makes no model calls.

```bash
sudo -u turbobid bash -c 'cd /opt/turbobid/current && deploy/with_environment.sh eval .venv/bin/python -m eval cleanup eval/results/DATE-COMMIT-LABEL.json'
```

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

Point the domain's A record at `site_address`, set `domain_name` in `terraform.tfvars`, and run `terraform apply`. This updates two SSM parameters, `SITE_ADDRESS` for Caddy and `SITE_BASE_URL` for links in emails. Deploy (or re-run the last Deploy) and Caddy gets and renews the certificate (U-10). The bare IP now only redirects to HTTPS, so reach the site by its domain name.

`COOKIE_SECURE=true` in `deploy/settings.env` keeps the session cookie on HTTPS. If you remove the domain, set it back to `false` before deploying the site on HTTP.

## Destroying and re-creating

`terraform destroy` removes everything this folder created, the instance included, and with it the database on its disk. Take a dump first (`sudo systemctl start turbobid-backup.service`, see "Backups and restore") and copy it out of the bucket, because the bucket goes too: destroy stops at the bucket while it holds files, so empty it after keeping what matters. Re-creating is steps 1 to 5 again on the new instance, then the restore above.
