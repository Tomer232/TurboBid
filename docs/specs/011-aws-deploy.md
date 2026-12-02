# Spec 011: AWS resources, deploy and CD

## 1. Goal

Everything runs on AWS, created from code in this repo, and every merge to `main` deploys itself. If a deploy is bad, the previous version keeps running. Starts right after 001, so each later spec lands on a system that is already deployed.

Implements `docs/spec.md` section 7. Requirements: NF-21 to NF-23, NF-27, NF-31, NF-33, NF-36. It follows the course's deploy method (GitHub Actions, SSH to the instance, `uv`, systemd) and fixes the three gaps the course tutorial points out itself: units and settings not in git, no health check after restart, no way back.

```mermaid
flowchart TB
    DEV([merge to main]) --> GH[GitHub Actions: deploy]
    GH -->|SSH| EC2
    subgraph AWS us-east-1
        subgraph EC2[EC2, Ubuntu, Elastic IP]
            PX[reverse proxy :80/:443]
            PX --> WEB[web :3000]
            PX -->|/api/listing| LS[listing-api :8001]
            PX -->|/api/agent| AG[agent-api :8002]
            PX -->|/mcp| LS
            PR[pricing-api :8003]
            WK[worker]
            RL[listing-relay]
            PG[(Postgres 16 + pgvector<br/>127.0.0.1:5432)]
        end
        S3[(S3 bucket)]
        SQS[[events queue + DLQ]]
        SCH[EventBridge Scheduler group]
        SNS[SNS topic]
        BR[Bedrock]
        SSM[SSM Parameter Store: secrets]
    end
    EC2 --- S3
    EC2 --- SQS
    EC2 --- SNS
    EC2 --- BR
    SCH --> SQS
    EC2 -.reads at deploy.-> SSM
```

## 2. Functional requirements

**Resources as code (NF-36)**

- **I-0** The AWS account is the course's, not Tomer's. It may create IAM roles, SQS, SNS and an Elastic IP (confirmed by Tomer, 30 Nov 2026). **RDS may not be used** (course staff, 2 Dec 2026): the database runs on the instance (H-5). Before writing Terraform, the Builder gets from Tomer: the instance's id, type and region, and whether it already has an IAM role attached. If it has one, Terraform adds a policy to that role and does not replace it.
- **I-1** `infra/` holds Terraform for every resource below, in one configuration with variables for names, region, instance size and the allowed SSH address. Running it twice changes nothing.

  | Resource | Settings that matter |
  |---|---|
  | EC2 | **Not created here.** The course provides the instance; Terraform takes its id as a variable and only attaches to it: the Elastic IP, the security-group rules, and the instance role. A `t3.xlarge` is available, which is more than enough. The account already holds an earlier course project: leave its resources alone |
  | Security groups | Instance: 80 and 443 from anywhere, 22 from one configured address. No database port is open |
  | S3 | One private bucket, public access blocked. Prefixes: `listings/`, `models/`, `backups/` |
  | SQS | Events queue with a 120 s visibility timeout; dead-letter queue; redrive after 3 receives |
  | EventBridge Scheduler | A schedule group, and a role the scheduler assumes that may only send to the events queue |
  | SNS | One topic |
  | IAM instance role | Invoke the configured Bedrock models; read and write the bucket; send, receive, delete and change message visibility on the queue (the worker extends and hands back messages, spec 005 W-5 and W-7); subscribe and publish on the topic; create and delete schedules in the group and pass the scheduler role; read parameters under one prefix. Nothing wider |
  | SSM parameters | Placeholders for the session secret, database password and Langfuse keys; values are set by hand, never in Terraform files or state in git |
  | Budget | (should, NF-21) a monthly budget with an email alert |

- **I-2** Terraform state is not committed. `terraform fmt` and `terraform validate` run in CI.
- **I-3** `infra/README.md` lists, in order, every manual step: create the resources, set the secret values, add the GitHub secrets, first deploy. A new person can bring the system up from that page alone.

**On the instance (NF-22, NF-23)**

- **H-1** A bootstrap script, run once, installs what the services need, creates the directories, and installs the systemd units and the proxy configuration from the repo. Units and proxy configuration live in `deploy/` in git.
- **H-2** One systemd unit per process: `listing-api`, `listing-relay`, `agent-api`, `pricing-api`, `worker`, `web`. Each restarts on failure and logs to the journal.
- **NF-23.a** Every service listens on 127.0.0.1. Only the reverse proxy listens publicly.
- **H-3** Reverse proxy routes: `/api/listing/*` to listing-service's `/api/v1/*`, `/api/agent/*` to agent-service's `/api/v1/*`, `/mcp` to listing-service's MCP endpoint (ADR 002), everything else to the web app. No route reaches any `/internal/` path; a request for one returns `404`.
- **NF-27.a** (should) HTTPS with an automatically renewed certificate when a domain name is configured; plain HTTP on the Elastic IP otherwise.
- **H-5** Postgres 16 with the `vector` and `pg_trgm` extensions runs on the instance as its own systemd unit, installed by the bootstrap script, with its data on the instance's EBS volume. It listens on 127.0.0.1 only. One database, one schema and one role per service. The bootstrap script checks for at least 40 GB of free disk (the registry copy and its indexes) and stops with a clear message otherwise.
- **H-6** A nightly timer dumps every schema except the `registry_*` tables (they reload from data.gov.il) to `backups/` in the bucket and keeps the last 7 dumps. `infra/README.md` has the one-command restore.
- **H-4** Settings reach the services through one environment file written at deploy time from non-secret values in the repo plus the secrets read from SSM. The file is readable only by the service user and is never in git.

**Deploy and CD (NF-33)**

- **D-1** A workflow deploys on every push to `main`, after CI passed on that commit. It connects with the `EC2_HOST` and `EC2_SSH_KEY` repository secrets, as in the course tutorial.
- **D-2** Each deploy goes into a new release directory. Order: fetch the commit, install dependencies, build the web app, write the environment file, run the database migrations of each service, switch a `current` link to the new release, restart the units.
- **D-3** After the restart, the deploy checks every service's health route, retrying for up to 60 seconds. All healthy: the deploy succeeds and old releases beyond the last three are removed.
- **D-4** Any step failing, or a service not healthy in time: the `current` link goes back to the previous release, the units restart, the health check runs again, and the workflow fails with the failing step and the unit's last log lines in its output.
- **D-5** Migrations must be backward compatible with the previous release's code, because a rollback does not undo them. Every spec that adds a migration follows this rule: add first, remove in a later release.
- **D-6** A service that does not exist yet in the repo is skipped by the deploy, so this spec works from the moment only listing-service exists.

**One-off jobs, documented, run by hand**

- **J-1** Pre-load the NHTSA corpus (004). **J-2** Train the price model and upload the artifact (007). **J-3** The Bedrock smoke script (006b). **J-4** Load the seed listings. Each has one command in `infra/README.md` and can be re-run safely.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-22 | No secret value in git, in workflow logs, or in Terraform files. The workflow masks secrets |
| Least privilege | The instance role's policy names specific resources; no `*` resource except where AWS requires it, each such case commented |
| Repeatable | Destroying and re-creating everything from `infra/` plus the manual steps yields a working system |

## 4. Interfaces

Ports: listing-api 8001, agent-api 8002, pricing-api 8003, worker health 8004, web 3000. Service-to-service URLs use these on 127.0.0.1.

GitHub secrets: `EC2_HOST`, `EC2_SSH_KEY`. SSM prefix: `/turbobid/`.

## 5. Acceptance criteria

Checked in CI where possible; the rest on the real account, recorded in the PR.

1. **AC-1** CI: `terraform fmt -check` and `terraform validate` pass.
2. **AC-2** CI: a test reads the proxy configuration and confirms no route can reach a path beginning `/internal/`.
3. **AC-3** CI: a test reads every unit file and confirms each service binds to 127.0.0.1 and restarts on failure.
4. **AC-4** CI: the deploy script, run against a temporary directory with stub services, switches `current` on success and switches back when a stub reports unhealthy, exiting non-zero.
5. **AC-5** CI: the deploy script skips a service whose directory is absent.
6. **AC-6** Real: `terraform apply` creates everything except the instance; a second `apply` reports no changes. Nothing the course set up on the account or the instance is modified or removed.
7. **AC-7** Real: after a merge to `main`, the workflow deploys and the site answers on the Elastic IP; `/api/listing/healthz` returns `200` and `/internal/v1/listings/due` returns `404` from outside.
8. **AC-8** Real: from another machine, a connection to the database port is refused, and so are the service ports.
13. **AC-13** Real: a dump from H-6 is restored into an empty database and the services start against it.
14. **AC-14** Real: after an instance reboot, Postgres and every service come back without manual steps and the data is intact.
9. **AC-9** Real: a deliberately broken commit (a service that fails to start) leaves the previous version serving, and the workflow run shows the failure and the log lines.
10. **AC-10** Real: on the instance, calling Bedrock, S3, SQS, SNS and the scheduler with the instance role works; no access key exists on the machine.
11. **AC-11** Real: a message that fails three times is in the dead-letter queue.
12. **AC-12** The `infra/README.md` steps were followed by Tomer once, start to finish, and corrected where they were wrong.

## 6. Out of scope

Containers, autoscaling, multiple instances, a staging environment, monitoring dashboards and alarms beyond the budget alert, a managed or replicated database, point-in-time recovery.

## 7. Needs a person

Applying Terraform, setting secret values and adding GitHub secrets need Tomer's AWS and GitHub access. The Builder writes the code and the checklist; Tomer runs it, with the Architect's help. Open points for Tomer are in `docs/status.md`.

## 8. Left to the Builder

Which reverse proxy, the bootstrap details, how the environment file is assembled, Terraform file layout.
