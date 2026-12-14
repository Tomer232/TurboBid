import type { ReactNode } from "react";
import type { FindChoice, FindGuidance } from "@/lib/api/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** G-12, G-13: the agent's answer, in its lilac, as the car page's answers show it. The results
 * and the conversation use the same block, so a question back reads the same in both. */
export function AgentAnswer({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div data-agent-answer className={cn("flex flex-col gap-2 rounded-sm bg-agent px-3 py-2.5 text-ink", className)}>
      {children}
    </div>
  );
}

/** Whether the answer brings any notice, question or choice to show. */
export function hasGuidance(answer: FindGuidance): boolean {
  return Boolean(answer.notices?.length || answer.clarification || answer.alternatives?.length);
}

/** 050.2: revisions are complete requests. Only an explicit choice can broaden a search. */
export function SearchGuidance({ answer, onChoose }: { answer: FindGuidance; onChoose: (choice: FindChoice) => void }) {
  const choices = answer.clarification?.choices ?? answer.alternatives ?? [];
  return (
    <>
      {answer.notices?.map((notice, index) => (
        <p key={index} dir="auto" className="foreign type-body-sm wrap-anywhere">{notice}</p>
      ))}
      {answer.clarification && <p dir="auto" className="foreign wrap-anywhere">{answer.clarification.question}</p>}
      {choices.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {choices.map((choice, index) => (
            <Button key={index} type="button" variant="outline" className="max-w-full whitespace-normal" onClick={() => onChoose(choice)}>
              <bdi dir="auto" className="foreign wrap-anywhere">{choice.label}</bdi>
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
