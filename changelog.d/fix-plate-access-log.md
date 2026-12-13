### Fixed

- The access log records the route template (for example `/registry/plates/{plate}`) instead of the request path, so a typed plate no longer reaches the logs on any response, including requests stopped before routing (ADR 015, PLATE-1).
- An unhandled error on a route with a plate path parameter is logged with only its error type, route and request id. The exception, its cause, context, traceback and any SQL parameters, which can quote the plate, stay out of the logs; other routes keep the full traceback (ADR 015, PLATE-1).
