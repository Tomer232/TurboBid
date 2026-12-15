import { ApiError, problemFrom, UNREACHABLE } from "./request";

/** Sends one file as the multipart field `file`, with any other form `fields`, and reports
 * how much of it has gone.
 * `fetch` cannot report upload progress, so this is the one call that uses XMLHttpRequest.
 * A failure throws an ApiError with the problem, as `apiRequest` does. */
export function uploadFile<T>(
  url: string,
  file: File,
  onProgress: (fraction: number) => void,
  fields: Record<string, string> = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.setRequestHeader("Accept", "application/json");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = async () => {
      if (request.status >= 200 && request.status < 300) {
        resolve(JSON.parse(request.responseText) as T);
        return;
      }
      const answer = new Response(request.responseText, { status: request.status });
      reject(new ApiError(await problemFrom(answer)));
    };
    request.onerror = () => reject(new ApiError(UNREACHABLE));
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.append(name, value);
    form.append("file", file);
    request.send(form);
  });
}
