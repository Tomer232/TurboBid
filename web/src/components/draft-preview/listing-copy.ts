import { problemOf } from "@/lib/api/request";
import type { ListingTextIn, ListingTextOut, LocalizedText, Problem } from "@/lib/api/types";

/** What the listing text is written from: `POST /listings/text`, with the seller's request. */
export type CopyRequest = ListingTextIn;

export type WriteCopy = (request: CopyRequest) => Promise<ListingTextOut>;

export type CopyResult =
  | { kind: "none" }
  | { kind: "written"; text: ListingTextOut }
  /** The writer failed: the last good text stays, or the automatic title with no description. */
  | { kind: "fallback"; text: ListingTextOut; problem: Problem };

type Language = keyof LocalizedText;
type CopyField = keyof ListingTextOut;

const EMPTY: LocalizedText = { he: "", en: "" };

/** 065E: the title and description of one draft in both languages, written once for each
 * change that matters (the car, the reading or an instruction). An answer to an older request is
 * dropped. What the seller typed by hand stays, in each language and field, until they clear it. */
export class ListingCopy {
  result: CopyResult = { kind: "none" };
  writing = false;
  private generation = 0;
  private lastKey: string | null = null;
  private manual: Partial<Record<CopyField, Partial<LocalizedText>>> = {};

  constructor(
    private readonly write: WriteCopy,
    private readonly automaticTitle: () => LocalizedText,
    private readonly onChange: () => void,
  ) {}

  /** The text a listing would get now: the generated text under the seller's own edits. */
  current(): ListingTextOut | null {
    const base = this.result.kind === "none" ? null : this.result.text;
    if (!base && Object.keys(this.manual).length === 0) return null;
    const merged = (field: CopyField): LocalizedText => ({
      he: this.manual[field]?.he ?? base?.[field].he ?? "",
      en: this.manual[field]?.en ?? base?.[field].en ?? "",
    });
    return { title: merged("title"), description: merged("description") };
  }

  /** The text the draft already holds, as the base the seller's next request rewrites. */
  adopt(text: ListingTextOut): void {
    if (this.result.kind === "none") this.result = { kind: "written", text };
  }

  /** Records the seller's own words for one language of one field; null hands it back. */
  editByHand(field: CopyField, language: Language, text: string | null): void {
    const own = { ...this.manual[field] };
    if (text === null) delete own[language];
    else own[language] = text;
    this.manual = { ...this.manual, [field]: own };
    this.onChange();
  }

  /** Writes the text unless the same inputs were already written. Returns whether it asked. */
  async request(plate: string, mileage: number, instruction: string | null = null): Promise<boolean> {
    const key = JSON.stringify([plate, mileage, instruction]);
    if (key === this.lastKey && this.result.kind !== "fallback") return false;
    this.lastKey = key;
    const generation = ++this.generation;
    const current = this.current();
    const request: CopyRequest = { plate, mileage };
    if (instruction && current) request.edit = { instruction, current };
    this.writing = true;
    this.onChange();
    let result: CopyResult;
    try {
      result = { kind: "written", text: await this.write(request) };
    } catch (error) {
      const lastGood = this.result.kind === "none" ? null : this.result.text;
      const text = lastGood ?? { title: this.automaticTitle(), description: EMPTY };
      result = { kind: "fallback", text, problem: problemOf(error) };
    }
    if (generation !== this.generation) return true;
    this.result = result;
    this.writing = false;
    this.onChange();
    return true;
  }
}
