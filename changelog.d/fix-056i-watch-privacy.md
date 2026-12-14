### Fixed
- A watch question (`purpose=watch` on `POST /api/v1/listings/find`) no longer keeps the visitor's words: its request row holds a fixed marker with empty filters and results, even when the parse fails or is refused. It still counts once toward the guest or account search limit. Ordinary searches are unchanged (056I).
