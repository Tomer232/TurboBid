### Fixed

- Deleting a document from a listing whose check failed now removes the document's chunks, page text and private terms from agent-service, as a live deletion already did (043 RT-1). The failed check may have read and transcribed the document; before, that evidence stayed behind after the document was gone.
