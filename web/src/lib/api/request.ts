import type { Problem } from "./types";

/** An API answer that was not a success, carried as its problem body (NF-1). */
export class ApiError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.code);
  }
}

export const UNREACHABLE: Problem = { status: 0, code: "network_error", request_id: null };

export async function problemFrom(response: Response): Promise<Problem> {
  try {
    const body = (await response.json()) as Problem;
    if (typeof body.code === "string") return body;
  } catch {
    // Not a problem+json body (a proxy error page, for example): fall through.
  }
  return { status: response.status, code: "unknown", request_id: null };
}

/** Calls the API and returns its JSON body, or throws an ApiError with the problem. */
export async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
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
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** The problem behind anything a call threw. */
export function problemOf(error: unknown): Problem {
  return error instanceof ApiError ? error.problem : UNREACHABLE;
}

export function jsonBody(body: unknown): RequestInit {
  return { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } };
}
