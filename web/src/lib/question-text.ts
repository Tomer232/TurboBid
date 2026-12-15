/** Spec 008a's limits, as `QuestionIn` and `ReplyIn` in the contract state them: counted
 * after trimming. The client checks them before sending (NF-28); the server checks again. */
export interface TextLimits {
  min: number;
  max: number;
}

export const QUESTION_LIMITS: TextLimits = { min: 3, max: 500 };
export const REPLY_LIMITS: TextLimits = { min: 1, max: 1000 };
/** Spec 015, FA-1: what a visitor may type into "find me a car". */
export const FIND_LIMITS: TextLimits = { min: 1, max: 500 };

/** The `field_errors` key of the text's problem, or null when it can be sent. Characters are
 * counted as code points, as the server counts them, so an emoji is one. */
export function textProblem(text: string, { min, max }: TextLimits): string | null {
  const length = [...text.trim()].length;
  if (length === 0) return "missing";
  if (length < min) return "string_too_short";
  if (length > max) return "string_too_long";
  return null;
}

const POINTING_EN = /^(?:(?:does|do|has|is)\s+)?(?:it|this|this car|the car)\s+(?:actually\s+|really\s+)?(?:have|has|got|come with)\s+(?:one|it|that|them|those)\s*\??$/i;
const POINTING_HE = /^(?:האם\s+)?יש\s+(?:לו|לה|לרכב|ברכב)(?:\s+(?:באמת\s+)?(?:את\s+)?(?:זה|כזה|כזאת|כזו|אחד|אחת))?\s*\??$/;

/** Spec 063B: "Does it have one?" names no feature, and every question is read on its own, so
 * it is not sent: the buyer is asked which feature they mean. The assistant declines such a
 * question too, without guessing. */
export function pointsWithoutNaming(text: string): boolean {
  const question = text.trim().replace(/\s+/g, " ");
  return POINTING_EN.test(question) || POINTING_HE.test(question);
}
