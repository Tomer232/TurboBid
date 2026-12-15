"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { SellerIntake } from "./seller-intake";

/** 065B: the seller conversation `intake` as React state, told which account is signed in.
 * The intake outlives the component, so a remount carries on with the same car. */
export function useSellerIntake(intake: SellerIntake) {
  const { user } = useSession();
  const account = user === undefined ? undefined : (user?.id ?? null);
  const state = useSyncExternalStore(intake.subscribe, intake.read, intake.read);

  useEffect(() => {
    if (account !== undefined) intake.setAccount(account);
  }, [intake, account]);

  return {
    ...state,
    start: (words: string | null) => intake.start(words),
    submit: (words: string) => intake.submit(words),
    filesSettled: (reading: number | null) => intake.filesSettled(reading),
    draftRevision: intake.draftRevision(),
    uploadQueue: intake.uploadQueue(),
    addFiles: (files: File[]) => intake.addFiles(files),
    retrySave: () => intake.retrySave(),
    leave: () => intake.leave(),
  };
}

export type SellerIntakeConversation = ReturnType<typeof useSellerIntake>;
