/** 065A: the web-only signals between the header, the home page and the conversation. Sell opens
 * the seller's workspace, with the words that asked for it if any; Buy starts the live home again;
 * submit tells listeners about a buyer turn before the layout changes for it. */
export type WorkspaceEvent =
  | { kind: "sell"; words: string | null }
  | { kind: "buy"; viewGeneration: number }
  | { kind: "submit"; turnId: string; viewGeneration: number; words: string };

export type WorkspaceListener = (event: WorkspaceEvent) => void;

/** Listeners run synchronously, so a submit listener still sees the view the buyer sent from. */
export class WorkspaceEvents {
  private readonly listeners = new Set<WorkspaceListener>();

  subscribe(listener: WorkspaceListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: WorkspaceEvent): void {
    this.listeners.forEach((listener) => listener(event));
  }
}
