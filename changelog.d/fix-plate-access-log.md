### Fixed

- The access log records the route template (for example `/api/v1/registry/plates/{plate}`) instead of the request path, so a typed plate no longer reaches the logs on any response, including requests stopped before routing (ADR 015, PLATE-1).
