"""Worker entry point: `python -m worker.main` (or the `turbobid-worker` script).

One process: the poll loop in the main thread, handlers in a pool of up to 5 threads,
the sweeper and the health endpoint in background threads. SIGTERM (and Ctrl-C) stop
the poll loop; running handlers get up to 30 s to finish (W-7).
"""

from __future__ import annotations

import logging
import os
import signal
import sys
import threading
from collections.abc import Callable, Iterable
from dataclasses import dataclass

import boto3
from tb_common.logs import configure_logging

from worker.agent_client import AgentClient
from worker.consumer import Consumer
from worker.email_topic import EmailTopic
from worker.handlers import HANDLERS, Deps
from worker.health import make_server, serve_in_background
from worker.listing_client import ListingClient
from worker.scheduling import AuctionCloseScheduler
from worker.service_client import ServiceClient
from worker.settings import Settings, queue_arn_from_url
from worker.sweeper import Sweeper

SERVICE = "worker"
log = logging.getLogger("worker.main")


@dataclass
class Worker:
    consumer: Consumer
    sweeper: Sweeper | None
    service_clients: list[ServiceClient]

    def stop(self) -> None:
        self.consumer.stop()
        if self.sweeper is not None:
            self.sweeper.stop()


def build(settings: Settings) -> Worker:
    sqs = boto3.client("sqs", region_name=settings.aws_region)
    scheduler = boto3.client("scheduler", region_name=settings.aws_region)
    listing_service = ServiceClient(
        settings.listing_service_url,
        timeout=settings.http_timeout_seconds,
        retries=settings.http_retries,
    )
    agent_service = ServiceClient(
        settings.agent_service_url,
        timeout=settings.http_timeout_seconds,
        retries=settings.http_retries,
    )
    listing = ListingClient(listing_service)
    deps = Deps(
        listing=listing,
        agent=AgentClient(agent_service),
        email=EmailTopic(
            boto3.client("sns", region_name=settings.aws_region),
            settings.notifications_topic_arn,
        ),
        scheduler=AuctionCloseScheduler(
            scheduler_client=scheduler,
            sqs_client=sqs,
            queue_url=settings.events_queue_url,
            queue_arn=settings.events_queue_arn or queue_arn_from_url(settings.events_queue_url),
            group_name=settings.scheduler_group,
            role_arn=settings.scheduler_role_arn,
        ),
    )
    consumer = Consumer(
        sqs_client=sqs,
        queue_url=settings.events_queue_url,
        handlers=HANDLERS,
        deps=deps,
        max_in_flight=settings.max_in_flight,
        wait_seconds=settings.poll_wait_seconds,
        shutdown_grace_seconds=settings.shutdown_grace_seconds,
    )
    sweeper = (
        Sweeper(listing, settings.sweep_interval_seconds) if settings.sweeper_enabled else None
    )
    return Worker(
        consumer=consumer, sweeper=sweeper, service_clients=[listing_service, agent_service]
    )


def install_signal_handlers(stop: Callable[[], None], signals: Iterable[int]) -> None:
    """Call `stop` on each signal. Must run in the main thread."""

    def _on_signal(signum: int, _frame: object) -> None:
        log.info("stop signal received", extra={"signal": signal.Signals(signum).name})
        stop()

    for signum in signals:
        signal.signal(signum, _on_signal)


def main() -> None:
    settings = Settings.from_env()
    configure_logging(SERVICE, settings.log_level)
    worker = build(settings)
    install_signal_handlers(worker.stop, (signal.SIGTERM, signal.SIGINT))

    health = make_server(
        settings.health_host,
        settings.health_port,
        lambda: worker.consumer.healthy(settings.health_max_age_seconds),
    )
    serve_in_background(health)
    if worker.sweeper is not None:
        threading.Thread(target=worker.sweeper.run, name="sweeper", daemon=True).start()

    clean = worker.consumer.run()
    health.shutdown()
    for client in worker.service_clients:
        client.close()
    logging.shutdown()
    if not clean:
        # Handler threads that overran the grace period would block a normal exit; their
        # messages were never deleted, so SQS redelivers them.
        os._exit(1)
    sys.exit(0)


if __name__ == "__main__":
    main()
