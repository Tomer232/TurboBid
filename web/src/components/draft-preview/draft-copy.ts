import { apiRequest, jsonBody } from "@/lib/api/request";
import type { LocalizedText, SellDraftOut } from "@/lib/api/types";
import type { DraftRevision } from "@/components/sell-uploads/draft-revision";
import { newOperationId } from "@/components/sell-uploads/draft-revision";
/** PD-3: the description the listing will carry, saved to the draft in turn with every other
 * write, so the copy and the terms share one revision order. */
export function saveDraftDescription(writes: DraftRevision, draftId: string, description: LocalizedText): Promise<SellDraftOut> {
  return writes.write(async (expectedRevision) => {
    const draft: SellDraftOut = await apiRequest(`/api/listing/sell/drafts/${encodeURIComponent(draftId)}`, {
      method: "PATCH",
      ...jsonBody({ expected_revision: expectedRevision, operation_id: newOperationId(), description }),
    });
    return { revision: draft.revision, value: draft };
  });
}
