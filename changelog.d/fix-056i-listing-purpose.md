### Fixed
- A watch question (`purpose=watch` on `POST /api/v1/listings/find`) now reaches agent-service's filter route as `purpose: watch`, so its words, prompt and reply stay out of Langfuse, the logs and the shared parse cache there too. An ordinary search sends exactly the body it sent before (056I).
