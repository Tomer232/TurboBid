"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { StoredDraftFile } from "./draft-files-api";
import type { DraftRevision } from "./draft-revision";
import { UploadQueue } from "./upload-queue";

export interface UploadQueueProps {
  draftId: string;
  revision: DraftRevision;
  /** The files a resumed draft already holds, and the km its meter gave if they came from one;
   * read once, when the queue starts. */
  storedFiles?: StoredDraftFile[];
  resumedMeterKm?: number | null;
  lowestKm: number | null;
  onSettled: (reading: number | null) => void;
}

/** One queue for one draft. The parent keys this by draft, so another car starts a new queue
 * and the old one, stopped on unmount, ignores its late answers. */
export function useUploadQueue(props: UploadQueueProps) {
  const { draftId, revision, storedFiles = [], resumedMeterKm = null, lowestKm, onSettled } = props;
  const [queue] = useState(() => new UploadQueue({ draftId, revision, storedFiles, resumedMeterKm }));
  useEffect(() => queue.follow(lowestKm, onSettled), [queue, lowestKm, onSettled]);
  useEffect(() => {
    queue.start();
    return () => queue.stop();
  }, [queue]);
  const entries = useSyncExternalStore(queue.subscribe, queue.entries, queue.entries);
  return { queue, entries };
}
