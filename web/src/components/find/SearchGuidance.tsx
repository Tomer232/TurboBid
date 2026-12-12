import type { FindChoice, FindGuidance } from "@/lib/api/types";
import { Button } from "@/components/ui/button";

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
