import type { Problem } from "./types";

/** An API answer that was not a success, carried as its problem body (NF-1). */
export class ApiError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.code);
  }
}

export const UNREACHABLE: Problem = { status: 0, code: "network_error", request_id: null };

/** `Retry-After` in seconds, when the header holds a number of seconds. */
function retryAfterSeconds(response: Response): number | undefined {
  const seconds = Number(response.headers.get("Retry-After") ?? Number.NaN);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

export async function problemFrom(response: Response): Promise<Problem> {
  const retryAfter = retryAfterSeconds(response);
  const withRetryAfter = (problem: Problem): Problem =>
    retryAfter === undefined ? problem : { ...problem, retry_after: retryAfter };
  try {
    const body = (await response.json()) as Problem;
    if (typeof body.code === "string") return withRetryAfter(body);
  } catch {
    // Not a problem+json body (a proxy error page, for example): fall through.
  }
  return withRetryAfter({ status: response.status, code: "unknown", request_id: null });
}

/** Calls the API and returns its JSON body with the response headers, or throws an ApiError
 * with the problem. */
export async function apiExchange<T>(url: string, init?: RequestInit): Promise<{ body: T; headers: Headers }> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: { Accept: "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiError(UNREACHABLE);
  }
  if (!response.ok) throw new ApiError(await problemFrom(response));
  const body = response.status === 204 ? (undefined as T) : ((await response.json()) as T);
  return { body, headers: response.headers };
}

/** Calls the API and returns its JSON body, or throws an ApiError with the problem. */
export async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  return (await apiExchange<T>(url, init)).body;
}

/** The problem behind anything a call threw. */
export function problemOf(error: unknown): Problem {
  return error instanceof ApiError ? error.problem : UNREACHABLE;
}

export function jsonBody(body: unknown): RequestInit {
  return { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } };
}
