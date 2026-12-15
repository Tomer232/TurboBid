### Added

- `POST /api/v1/sell/drafts/{draft_id}/inspect-file` says what a seller's file is before it is stored: gallery, licence, odometer, document or uncertain, the odometer's total km only when read without doubt, and whether its plate matches the draft without exposing the digits. A PDF is a private document with no model call; an image gets one Claude Sonnet vision call through agent-service's new `POST /internal/v1/sell/inspect-file`, bounded at 12 s, and nothing is written but the sell chat's request count (065C).
