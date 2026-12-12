# First presentation deployment (051d)

Use only on the single presentation host with the standard local Postgres cluster.
Keep CI and Deploy enabled. This procedure does not change AWS settings or schedules.

## Operator checklist

1. Confirm the candidate contains this deploy script, the compatible agent, listing,
   web and worker, and passed owner and buyer checks in both languages. Finish any
   older deploys before arming. Do not rerun an older workflow revision.
2. Arrange a maintenance window. Pause external schedules and independent writers
   and consumers. Confirm no registry import or nightly backup is running or due.
   The host cannot stop remote producers. Keep SQS and pending outbox rows intact.
   Allow for the workflow's 30-minute limit and free space on both the configuration
   and Postgres volumes exceeding three times the full database size plus 1 GiB.
3. Check the existing release is serving with legacy defaults, no genuine history,
   no history key and at least one live listing eligible for find through the end
   of deployment. Expired auctions alone block activation. Start at agent 0004 and listing
   0027 with an empty `listing.badge_catalogue_upgrade`. A pending refresh can
   trigger billed document reads on startup. Investigate it without clearing it.
   Keep session secret, address hash salt, both database URLs, files bucket, events
   queue URL and proxy configuration unchanged on every attempt. Set the following
   flat SSM overrides before Deploy runs.

   | Name | Value |
   | --- | --- |
   | `/turbobid/HISTORY_ORIGIN` | `presentation` |
   | `/turbobid/DISCLOSURE_PUBLICATION` | `live` |
   | `/turbobid/SELLER_REVIEW_BEFORE_PUBLISH` | `true` |

4. On the host, once only, run
   `sudo install -o root -g root -m 0600 /dev/null /etc/turbobid/presentation.request`.
   Root needs read access to the repo URL to fetch the exact commit into its own
   Git directory. The next compatible Deploy builds before stopping Caddy, relay, worker, web and
   APIs. Systemd conditions under each unit's `051.conf` block restarts while its
   `/etc/turbobid/hold-<unit>` exists. A full dump is restored into a new restricted
   scratch database. Only a verified scratch database is dropped.
   The staged migration must reach agent 0005 and listing 0031 before rebuilding
   shadow publications. The listing models read the odometer columns added in 0031.
5. Confirm the logged live and evaluated counts match and review the moved count.
   Verify all five services, Caddy, public and owner views and queue processing
   before resuming schedules. When an outbox row is pending, its oldest row must
   be sent within the health timeout. The proxy checks require HTTP 200 from both
   health routes and the Hebrew and English home pages, with a valid certificate for the configured
   domain. Keep the overrides and `presentation.live`, which replaces the request
   before the Caddy gate opens. While activation is pending, Caddy also requires
   a temporary probe file in `/run` that disappears on reboot. Caddy binds only
   to loopback during checks, even if the deploy shell dies. Public listeners
   start only after all four routes pass and inventory is rechecked.
   Subsequent deploys use normal D-4 rollback
   between compatible releases. Retain the private backups through acceptance and
   handle them as secrets. They are local and outside nightly backup rotation.
   After explicit acceptance, remove only `/etc/turbobid/presentation-backups/pinned`
   to allow the next successful deploy to prune the original release.

## Interrupted or failed deployment

Check the failed step and all six units. If interrupted, explicitly stop Caddy,
listing-relay, worker, web, listing-api and agent-api in that order and verify
inactivity. Never start an old consumer or purge the queue. Inspect the newest
root-only `/etc/turbobid/presentation-backups/attempt.*` locally. Keep the first
attempt's previous release path, original environment files and verified dump.
Do not paste private logs into CI. A failed restore can leave a scratch database.
Verify its exact name against the attempt log and ownership before manual cleanup.

Correct the failure and rerun the compatible Deploy without changing markers.
The live marker with `presentation.activating` or any remaining unit hold resumes
the gated procedure. A retry accepts agent 0005 with listing 0027 through 0031. Each attempt
takes a fresh backup. A pending count mismatch requires
investigating the database changes before retrying. Never clear it just to pass.
Once listing startup begins, normal processing may have changed counts and queued
new events. Retry with compatible binaries even if Caddy never started.

For a reader fallback follow the rollback section of
[the publication runbook](../services/listing/PUBLICATION.md) under maintenance
with compatible binaries. Preserve migrations, audit records and queue. Reconcile
host gates and settings with the release owner before resuming automation. This
deploy refuses an automatic downgrade or any genuine-history configuration.
