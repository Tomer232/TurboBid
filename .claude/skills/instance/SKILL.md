---
name: instance
description: Read, start, stop and verify TurboBid's EC2 instance in the course AWS account, and re-run a failed Deploy. Use when the site is down, a Deploy run timed out, before a demo or review, or when Tomer asks for the instance state. Starting the instance costs money and needs Tomer's yes each time.
---

# The TurboBid instance

The course's budget keeper stops every running instance at about 01:00, 08:00 and 16:00 Israel time. A site that is down or a Deploy run that fails on an SSH timeout is, first, a stopped instance.

```mermaid
flowchart LR
    S[state] -->|stopped| A{Tomer's yes?}
    A -->|yes| ST[start] --> W[wait until running]
    W --> D[re-run the last Deploy if it failed]
    D --> V[verify from outside]
    S -->|running| V
```

Nothing account-specific is written in this repository, which is public. The public URL is https://turbobid.oz-ai.click. The instance id and Elastic IP come from Terraform's state on this PC.

```bash
terraform -chdir=infra output -raw instance_id
terraform -chdir=infra output -raw site_address
```

## Reaching the account

- **The AWS connector**, when it is connected: use it for reads. It has gone "connection was invalidated" before; Tomer reconnects it in the connector settings.
- **The CLI otherwise:** the profile `turbobid-course`. The default profile is Tomer's personal account, so every command sets `AWS_PROFILE=turbobid-course`. In Git Bash also `export MSYS_NO_PATHCONV=1`, or the `/turbobid/...` SSM names are rewritten into Windows paths.

## State (free, always allowed)

```bash
AWS_PROFILE=turbobid-course aws ec2 describe-instances --region us-east-1 \
  --instance-ids "$(terraform -chdir=infra output -raw instance_id)" \
  --query 'Reservations[0].Instances[0].[State.Name,LaunchTime]' --output text
```

Report the state and the next keeper stop.

## Start (billed: Tomer's yes first)

Ask with the reason and the cost: about $0.17 an hour while running, and it runs until the next keeper stop unless stopped sooner. An earlier yes does not cover a later start.

```bash
AWS_PROFILE=turbobid-course aws ec2 start-instances --region us-east-1 \
  --instance-ids "$(terraform -chdir=infra output -raw instance_id)"
AWS_PROFILE=turbobid-course aws ec2 wait instance-status-ok --region us-east-1 \
  --instance-ids "$(terraform -chdir=infra output -raw instance_id)"
```

The Elastic IP stays the same, and the services come back by themselves (spec 011 AC-14). Then verify.

## Stop (when Tomer asks, or after a demo he says is over)

```bash
AWS_PROFILE=turbobid-course aws ec2 stop-instances --region us-east-1 \
  --instance-ids "$(terraform -chdir=infra output -raw instance_id)"
```

Never touch any other instance in the account: it is shared by the class.

## Re-run a Deploy that failed while the instance was stopped

```bash
gh run list --workflow Deploy --limit 5
gh run rerun <run id>
gh run watch <run id>
```

Re-run only the latest run for `main`; it deploys the newest commit. A run that fails with the instance running is a real failure: read its log (`gh run view <run id> --log-failed`), find the cause, and hand the fix to a Builder.

## Verify from outside

The bare IP now only redirects to HTTPS, and the domain name answers only while the instance is running.

```bash
for path in /api/listing/healthz /api/agent/healthz /he /en /internal/v1/listings/due; do
  curl -s -o /dev/null -w "%{http_code} $path\n" "https://turbobid.oz-ai.click$path"
done
```

Expected: `200` for the first four and `404` for the internal path. Public API paths are `/api/listing/<path>` and `/api/agent/<path>`; the proxy adds `/api/v1`.

Which commit is serving, over SSH (the key and user are in `docs/status.md`, "How this PC reaches the course account"):

```bash
site=$(terraform -chdir=infra output -raw site_address)
ssh -i <key> ubuntu@"$site" readlink /opt/turbobid/current
```

The release folder's name ends with the first 12 characters of the commit.

## Real model calls

A call that reaches Bedrock is billed. One call to confirm a route works is covered by a yes to verify the deploy; a batch (the smoke script, an evaluation run) needs its own yes with a cost estimate.

A Hebrew request body sent from Git Bash with `curl -d` arrives mangled. Write it to a UTF-8 file and send it with `--data-binary @file`.

## Before a demo, the presentation or the staff review

State, start with Tomer's yes, verify, and tell Tomer the time of the next keeper stop so the session does not run across it.
