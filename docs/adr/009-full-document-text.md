# ADR 009: store each document's full text, guard every buyer output

Status: accepted, 10 Dec 2026 (Tomer decided: full text becomes a searchable source for every document type; the text is stored as-is; hard code rules filter what reaches a buyer; consent is a notice at upload, not a checkbox. The guard's design, the retention rule and the Langfuse rule are the Architect's.)

Supersedes ADR 008 section 3 ("privacy by construction": page text is never stored, chunks are built only from facts) and the D-13 sentence "nothing private is stored". The fact catalogue, the two badges, the ownership window and the source order of ADR 008 stay.

## Context

ADR 008 kept only a fixed catalogue of facts from each document and dropped the page text. That made privacy simple, but every printed detail outside the catalogue became unanswerable. On 10 Dec a buyer asked when the Audi's comprehensive policy is in force. The dates were printed on page 1; the reader never extracted them, and the assistant answered that there were no coverage dates (spec 042 adds those two fields). Each such miss needs a new catalogue field, a prompt change and a re-read. The catalogue cannot keep up with what sellers upload: insured drivers, excess terms, the garage's notes, the parts replaced.

Real documents carry private data on the same pages: the owner's and other drivers' names and ID numbers, addresses, phone numbers, emails, policy, claim and account numbers, the VIN, premiums and payment details. Once full text is searchable, any of it can reach a buyer through an answer, a citation quote, public evidence, the MCP endpoint or an email unless something stops it.

## Options

1. **Redact before storing.** The reader masks private spans in the transcript, and only the masked text is stored.
   - No private data at rest.
   - Names and addresses have no reliable pattern, so redaction depends on the model listing them. A miss is stored and later served, so an output filter is needed anyway.
   - A better rule needs every document read again on Bedrock: the original text is gone.
2. **Store as-is, filter at every output.** The full transcript and the list of private terms the model found are stored in Postgres. One deterministic guard in code masks private spans wherever text leaves toward a buyer or a model, and the search index is built from guarded text.
   - Private data at rest, in Postgres and in its backups.
   - The guard is the security boundary, and it must cover every buyer-facing route.
   - A better rule applies to every stored document with a code deploy and a rebuild of the chunks, with no Bedrock read.

## Decision

Option 2 (Tomer, 10 Dec).

```mermaid
flowchart LR
    F[file] --> R[reader: catalogue facts<br/>as today, 037a + 042]
    F --> T[transcriber: full page text<br/>+ private terms]
    T --> TR[(document_transcripts<br/>raw text, private terms)]
    TR --> G1[guard] --> CH[(chunks kind transcript<br/>masked text, embedding, tsvector)]
    CH --> G2[guard again at read] --> A[assistant model]
    A --> G3[guard on answer text<br/>and citation quotes] --> B([buyer: web, MCP, email])
    FA[(facts)] --> G4[guard + no VIN] --> B
```

### 1. What is stored

- One transcript per read document: every page's text as printed, in its own language, and the list of private terms (names, ID numbers, addresses, phones, emails, birth dates, policy, claim, account, card and contract numbers) the model found on those pages.
- The raw transcript is read only by code that builds chunks. No route returns it, no log line or trace holds it, and no person reads it through the product.
- Catalogue facts stay as ADR 008 and 042 define them, scrubbed at read time. The badges read only facts.

### 2. The guard is code

One pure function, in the shared library so both services run the same rules, masks:

- every private term stored for the listing's documents;
- Israeli ID numbers (check digit), phone numbers, emails;
- policy, claim, customer, account, card, reference and contract numbers next to their label (042 PI-2);
- a person's name, address or birth date after its label (for example "שם המבוטח", "כתובת", "Name:", "Address:"), to the end of the value;
- VINs: a 17-character VIN, the listing's VIN, and a chassis number after its label;
- money amounts (ADR 008: no money is published).

The listing's plate follows the existing rules: it is never masked. Business names (an insurer, a garage, a dealer) are not private.

It runs at five boundaries: when transcript chunks are built (so embeddings and full-text search never index a private term), when chunks are read for the assistant (so the model and its traces see masked text), on every answer sentence and citation quote, on every document-derived or AI-written text field in listing-service (public evidence, assistant answers, the MCP endpoint), and on such text in every email and notification. Text a seller types, a reply included, is shown as written: it is the seller's choice and responsibility (Tomer, 10 Dec). An AI answer that cites a seller reply is still guarded, so the AI never repeats a private detail from a document. Money from documents is never shown to buyers (Tomer, 10 Dec). A prompt instruction not to reveal private data is an extra layer, never the boundary.

A buyer never sees a VIN: the `vin` and `vin_ending` facts stay for the seller and the badge rules and are left out of public evidence.

### 3. Langfuse

Traces hold only guarded text. The transcriber's calls are traced with token counts and page counts and no content, as the reader's are (037a NF-26). The assistant's model steps are traced as today; the chunk text inside them was masked before the model saw it, so the trace holds `[הוסר]` where the private span was. Raw transcripts never reach Langfuse.

### 4. Consent

One line beside the document upload, in Hebrew and English: the files are read by an AI model (Claude on AWS Bedrock), and private details are never shown to buyers. No checkbox. Tomer approved this as the seller notice for the demo.

### 5. Retention

- Deleting a document deletes its transcript, its private terms and its transcript chunks in the same flow that deletes its fact chunks today.
- When a listing closes (sold, unsold or withdrawn), its transcripts, private terms and transcript chunks are deleted. Buyers can no longer ask questions on a closed listing, so the text has no use. Facts and badges stay.
- Nightly database backups in the private S3 bucket expire after 14 days, so deleted text leaves the backups within 14 days.

## Consequences

- Any printed detail can be answered and cited, in either language, without a catalogue change. The coverage-dates question that triggered this would have been answered from the transcript.
- Private data sits at rest in Postgres on the instance's encrypted disk and in encrypted S3 backups for up to 14 days. Anyone with database access can read it. The account is the course's shared account; this is accepted for the demo.
- The guard is the boundary. A route that serves buyer text without it is a leak, so every such route has a test that plants private data and asserts it is masked, and the guard itself is held to full branch coverage and an adversarial case set.
- A private term the model did not list, written without a label and without a pattern (a bare name inside a sentence), can still pass the guard. That is the residual risk of option 2. Option 1 has the same gap.
- Every document needs a second kind of model call. Spec 043 measures the cost per page and the latency.
- The quote check (Q-3) checks a buyer's quote against masked text, so a citation never shows a masked span.
- The 013b evaluation sets assume chunks built from facts. Transcript chunks change what retrieval returns and make some "not provided" cases answerable; 043 lists what 013b must change.
- Requirements that change: D-8, D-12, D-13, R-2, NF-26, and new D-16, D-17, NF-42.
