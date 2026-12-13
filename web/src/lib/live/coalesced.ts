/**
 * Runs `read` at most once at a time. A request made while a read is in flight is answered
 * by one more read that starts after it, however many requests came meanwhile: the read in
 * flight may have started before whatever prompted them. `read` must not reject.
 */
export function coalesced(read: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let queued: Promise<void> | null = null;

  function request(): Promise<void> {
    if (running === null) {
      running = read().finally(() => {
        running = null;
      });
      return running;
    }
    queued ??= running.then(() => {
      queued = null;
      return request();
    });
    return queued;
  }

  return request;
}
