import os from "node:os";
import path from "node:path";

// 065K: ports apart from the shared suite (3100, 4010) and the visual captures (4310), so a
// rehearsal never reuses another job's servers. 4190 is avoided: browsers refuse it.
export const DEMO_APP_PORT = Number(process.env.DEMO_APP_PORT ?? 3110);
export const DEMO_API_PORT = Number(process.env.DEMO_API_PORT ?? 4110);
export const DEMO_BASE_API_PORT = Number(process.env.DEMO_BASE_API_PORT ?? 4111);
export const DEMO_API_URL = `http://127.0.0.1:${DEMO_API_PORT}`;

/** Logs, timelines and traces; outside the repository so nothing private is committed. */
export const DEMO_LOG_DIR = process.env.DEMO_LOG_DIR ?? path.join(os.tmpdir(), "TurboBid-065K");
