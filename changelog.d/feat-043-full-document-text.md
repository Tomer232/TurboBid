### Added

- Every read document is transcribed page by page by Sonnet and cut into transcript chunks, so the assistant can answer from anything printed on a document, citing its page (spec 043 TX-1 to TX-5, TC-1 to TC-4).
- `python -m listing.request_transcripts <listing_id> ...` asks for the transcription of every read document of those listings (spec 043 TX-6).
- A line beside every document upload says the files are read by Claude on AWS Bedrock and that private details are never shown to buyers (spec 043 CN-1).
- The private bucket's `backups/` objects expire after 14 days (spec 043 RT-3).

### Changed

- One buyer guard in `tb_common` masks names, ID numbers, phones, emails, policy and other labelled numbers, VINs and money from documents in every chunk the assistant sees, every answer sentence and quote, the retrieval route, public document facts, the MCP tools and the Langfuse traces; the plate and money from other sources, such as the registry list price and the starting price, stand (spec 043 GD-1 to GD-7, TR-2).
- Buyers never see a VIN: the registry card's `vin`, the `vin` registry fact and `vin` and `vin_ending` document facts are left out of every buyer payload and of what the assistant gets; the seller still sees them (spec 043 GD-5).
- Deleting a document, or closing its listing, deletes its transcript text and chunks (spec 043 RT-1, RT-2).
