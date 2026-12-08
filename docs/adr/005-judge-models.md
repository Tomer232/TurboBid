# ADR 005: the evaluation judge is Claude Sonnet 5.5, with Amazon Nova as backup

Status: accepted, 8 Dec 2026 (Tomer)

## Context

R-9 and NF-19 said a GPT model on Bedrock judges answer faithfulness, because staff's limit was stated as "Claude Sonnet or lower, GPT-4 or lower" and a judge from another family does not share the writer's blind spots.

On 8 Dec the limit was read from the account itself. The `students` group has an inline policy, `RestrictBedrockToStandardModels`, that denies `bedrock:InvokeModel` and `bedrock:Converse` on everything except:

| Family | Models |
|---|---|
| Claude | Sonnet 4.6, Sonnet 5, Sonnet 5.5, Haiku 4.5, Haiku 5.5 |
| Amazon Nova | Pro, Lite, Micro, 2 Lite |

No OpenAI model is on the list. A real call to `us.openai.gpt-6.2-sol` and to `us.openai.gpt-6.1-terra` was refused with an explicit deny. The deny binds student users, not the instance role, so the role could be given an OpenAI model; that would go around a limit the staff set on purpose, and is not done.

Real calls on 8 Dec, one Hebrew case each, with the judge's prompt:

| Model | Converse `outputConfig.textFormat` (JSON schema) | Forced tool call |
|---|---|---|
| `us.anthropic.claude-sonnet-5-5` | accepted, a text block came back | not tried (006b BR-1: Sonnet 5.5 rejects a forced `tool_choice`) |
| `us.amazon.nova-pro-v1:0` | refused: "This model doesn't support the outputConfig field" | a `verdict` tool call with a Hebrew sentence list |
| `us.amazon.nova-2-lite-v1:0` | refused, same message | a `verdict` tool call, `faithful: false` |

Standard on-demand prices, us-east-1, per million tokens (AWS Price List API, 8 Dec): Sonnet 5.5 $2.20 in, $11.00 out; Nova Pro $0.80, $3.20; Nova 2 Lite $0.33, $2.75.

## Options

1. Nova Pro judges, Nova 2 Lite is the backup. A different family from the writer.
2. Ask staff to allow an OpenAI model. Keeps R-9 as written; the evaluation waits for their answer a week before the review.
3. Claude Sonnet 5.5 judges, Nova Pro and Nova 2 Lite are backups. The strongest allowed model, but the same model that wrote the answers.

## Decision

Option 3 (Tomer): use the strongest model the account allows. The judge is `us.anthropic.claude-sonnet-5-5`; when it cannot give a verdict, `us.amazon.nova-pro-v1:0` is tried, then `us.amazon.nova-2-lite-v1:0`. Staff are not asked for an OpenAI model.

## Consequences

- The judge is no longer from a different family. What checks it is the 20 hand verdicts (R-9, EV-5): the report says the judge is the model that wrote the answers and shows the agreement beside the faithfulness number.
- Each verdict records the model that gave it, and the report counts verdicts per model, so a run where a backup judged is visible.
- The judge request has two shapes: JSON-schema output for Claude, a forced tool call for Nova. The OpenAI-only request field is removed.
- The instance role allows the two Nova models as well; the judge's main model is the product model it already allows.
- Changed text: requirements R-9, NF-19, the constraints table and O-1; `docs/spec.md` section 8; `CLAUDE.md` fixed constraints; spec 013 section "Decided on 8 Dec 2026", which is the build brief.
