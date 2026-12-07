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

- **J-1** The first full registry load (014: `POST /internal/v1/registry/load`, then poll the run until it ends), with 014's AC-18 and AC-19 checked right after. **J-3** The Bedrock smoke script (006b, `python -m agent.read_folder <folder>`). **J-4** Load the seed listings, once a seed script exists. Each has one command in `infra/README.md` and can be re-run safely. (J-2, the price model, is dropped while 007 is on hold.)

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

## 9. Update, 6 Dec 2026: build it now, apply it later

Staff have not yet said whether the RAGFlow instance may be overwritten (`docs/status.md`, "Needs Tomer"). Tomer decided (6 Dec) to **build everything in this spec now, without touching AWS**, so that deploying is one run once staff answer. This section adds what is known since the spec was written; where it conflicts with sections 1 to 8, this section wins.

**Build now, verify now:** everything under `infra/` and `deploy/`, the deploy workflow, `infra/README.md`, and AC-1 to AC-5 green in CI. **Wait for the instance:** AC-6 to AC-14. The Builder makes no AWS call of any kind (no `terraform plan` or `apply`, no CLI), and every account-specific value (instance id, role name, account id, addresses) is a Terraform variable or a GitHub secret, never written in the repo, which is public.

**The target, as read on 2 Dec (replaces I-0's "gets from Tomer")**

| | |
|---|---|
| Instance | The course's RAGFlow instance: Ubuntu, `t3.xlarge`, 50 GB disk, us-east-1. Passed in as `instance_id` |
| Instance role | Already attached, with its own Bedrock-only policy. Terraform takes `instance_role_name` and **attaches one new TurboBid policy** to it. It never edits, replaces or detaches what is there |
| Elastic IP | None today: Terraform allocates one and associates it |
| Security groups | Terraform creates a TurboBid group (I-1's rules) and adds it to the instance. It does not modify the instance's existing groups |
| Other projects | The AgroPilot instance, its Elastic IP, bucket and role are never referenced, not even as data sources |

- **U-1 Region.** us-east-1 everywhere. `services/worker/.env.example` still says `il-central-1` in `AWS_REGION` and in the example queue URL: correct it in this PR.
- **U-2 Models in the role policy.** Three model variables: `embedding_model_id` (default `amazon.titan-embed-text-v2:0`), `product_model_id` (Claude Sonnet 5.5; used for documents and answers) and `judge_model_id` (empty until staff name it; an empty value adds no statement). Whether Sonnet 5.5 must be called through a cross-region inference profile (`us.` prefix) is not yet known: when an id starts with a geography prefix, the policy allows the inference profile and the foundation model it routes to, in that profile's regions, each commented.
- **U-3 Schedules.** Terraform creates two EventBridge Scheduler schedules in the group, both sending to the events queue in the worker's message envelope (read it from `services/worker`): `registry.sync` daily at 02:00 Asia/Jerusalem (014 G-11.b) and `badges.reevaluate` daily at 04:00 Asia/Jerusalem, after the load (006c O-15). The worker's `registry.sync` handler is built in spec 009, not here.
- **U-4 Processes.** pricing-service is on hold and does not exist: there is no `pricing-api` unit in this build (D-6 already skips it; port 8003 stays reserved). The other five units stand.
- **U-5 Web app.** A Next.js production build served by `next start` on 127.0.0.1:3000, reaching the services through the URLs in `web/.env.example`. The release directory is a full checkout of the commit: listing-service reads `web/messages` from the repository root, so that path must exist in every release.
- **U-6 Postgres extensions.** The service roles are not superusers. The bootstrap script creates `vector` and `pg_trgm` as the `postgres` superuser in the one database; migrations must not need to create them. Agent-service's migrations may only assume they exist.
- **U-7 Langfuse.** Langfuse cloud (Tomer, 6 Dec), not the self-hosted stack in the course tutorial. `LANGFUSE_HOST` is a non-secret value in the repo; the two keys are SSM parameters under `/turbobid/`.
- **U-8 Not configured yet.** Until `EC2_HOST` and `EC2_SSH_KEY` exist, the deploy workflow ends **skipped, with a notice**, not failed: `main` must not show a red run on every merge while we wait. Once they exist, every D-step applies.
- **U-9 Settings.** The environment file (H-4) carries every variable the services read today: take the list from each service's settings module and `.env.example`, not from this spec. A CI test fails if a setting a service requires has no source in the deploy (repo value or SSM parameter).
- **U-10 HTTPS.** No domain yet, so plain HTTP on the Elastic IP. The proxy configuration takes an optional domain; setting one turns on HTTPS with automatic renewal (NF-27.a), with no other change.

- **U-11 SSH (decided 6 Dec).** The deploy runs from GitHub's hosted runners, which have no fixed address, so I-1's "22 from one configured address" cannot hold. Port 22 is open to any address (`ssh_allowed_cidrs = ["0.0.0.0/0"]`), key-only, password login off, as in the course tutorial. Rejected: OIDC with SSM Run Command (a new role and a different D-1) and a self-hosted runner on the instance. Revisit if the instance is ever exposed longer than the course.
- **U-12 Database roles.** One Postgres role per service (H-5) means one password per role: `LISTING_DATABASE_PASSWORD` and `AGENT_DATABASE_PASSWORD` in SSM, replacing I-1's single database password placeholder.

**Added acceptance criteria (CI)**

15. **AC-15** With no `EC2_HOST` secret, the deploy workflow's run is skipped with a notice and shows as not failed.
16. **AC-16** The U-9 test: every required setting of every service has a source in the deploy.
17. **AC-17** `terraform validate` passes with `judge_model_id` empty and with it set; no Terraform file contains an account id, instance id or IP address.

## 10. Update, 7 Dec 2026: TurboBid gets its own instance

Tomer decided (6 Dec, evening) that TurboBid runs on a **new instance of its own**, the same size as the RAGFlow one, and that the RAGFlow instance is left alone. The question to staff about overwriting RAGFlow is dropped. Where this section conflicts with sections 1 to 9, this section wins. Everything not named here stands: the bucket, queue, topic, schedules, parameters, budget, the model variables (U-2), SSH (U-11), the deploy and the bootstrap.

```mermaid
flowchart LR
    subgraph Before[Sections 1 to 9]
        V1[instance_id, instance_role_name<br/>variables] --> A1[attach to the course's instance:<br/>Elastic IP, extra group, extra policy]
    end
    subgraph Now[Section 10]
        T[Terraform] --> I[new instance, t3.xlarge]
        T --> R[its own role and profile]
        T --> G[its own security group]
        T --> E[Elastic IP]
        R --> I
        G --> I
        E --> I
    end
```

**What changes**

- **N-1 The instance is created here.** I-1's "Not created here" row and section 9's target table are replaced by this:

  | | |
  |---|---|
  | Instance | Created by Terraform. Ubuntu Server 24.04 LTS, x86-64, the current Canonical image read from AWS's public SSM parameter. `instance_type` variable, default `t3.xlarge` |
  | Disk | One encrypted gp3 root volume. `root_volume_gb` variable, default 50 (H-5 needs 40 GB free) |
  | Network | The account's default VPC, in one subnet chosen by the `availability_zone` variable (default `us-east-1a`). No new VPC or subnet |
  | Login | `ssh_key_name` variable: the name of a key pair that already exists in the account. Terraform does not create a key and never holds a private key |
  | Metadata | Instance metadata needs a session token (IMDSv2 only) |
  | Tags | `Name` is `name_prefix`; `Owner` from an `owner` variable, left out when empty (the class tags instances this way) |

- **N-2 Its own role.** Terraform creates the instance role and its instance profile, trusted by EC2 only, and attaches the one TurboBid policy (I-1's row, unchanged) to it. Nothing else is attached. The `instance_id` and `instance_role_name` variables are removed.
- **N-3 Its own security group.** The TurboBid group (I-1's rules, U-11) is the instance's only group.
- **N-4 The Elastic IP** is associated with the new instance.
- **N-5 A new image must not replace the machine.** When Canonical publishes a newer image, `terraform plan` must report no change: the instance, with the database on its disk, is only ever replaced on purpose.
- **N-6 Nothing else in the account is referenced.** No resource or data source names another instance, role, group or bucket. The AgroPilot and RAGFlow instances are never read.
- **N-7 `infra/README.md`** is corrected throughout: section 0 no longer waits for staff or mentions RAGFlow; section 1's variable table and "what it creates" paragraph match N-1 to N-4, and say what running costs (below) and that a stopped instance still pays for its disk and its Elastic IP; section 3 connects with the key named in `ssh_key_name`; "Destroying and re-creating" says `terraform destroy` now removes the instance and its database too, so a dump comes first. `terraform.tfvars.example` and `CHANGELOG.md` follow.
- **N-8 Outputs** gain `instance_id`.

**Cost, for Tomer's yes before `apply`** (us-east-1, on demand): the instance about $0.17 an hour while running, about $4 a day; the 50 GB disk about $4 a month and the Elastic IP about $3.60 a month, both also while stopped. Stop the instance when it is not in use.

**Acceptance criteria**

- **AC-6** is replaced. Real: `terraform apply` creates everything, the instance included; a second `apply` reports no changes; no resource that existed in the account before is modified or removed.
- **AC-17** stands: `terraform validate` passes with `judge_model_id` empty and set; no Terraform file holds an account id, instance id, key name or address.
18. **AC-18** CI, with the mocked provider (as `infra/tests` does today): the plan holds exactly one instance, of the default type `t3.xlarge`, with an encrypted 50 GB gp3 root volume, IMDSv2 required, the TurboBid security group as its only group, and the instance profile of the role Terraform creates.
19. **AC-19** CI: the instance role's trust policy allows only `ec2.amazonaws.com`, and the TurboBid policy is the only policy attached to it.
20. **AC-20** CI: with a different image id from the mocked image lookup, a second plan reports no change to the instance (N-5).
21. **AC-21** CI: no file under `infra/` contains a data source for an instance, a role or a security group (N-6), and neither `infra/` nor `deploy/` mentions RAGFlow.

**Still no AWS call from the Builder:** no `plan` or `apply` against the account, no CLI. Tomer applies it.

**Left to the Builder:** file layout, how the subnet is picked inside the default VPC, how AC-20 and AC-21 are tested.
