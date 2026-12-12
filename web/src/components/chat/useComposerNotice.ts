import { useEffect, useState } from "react";

/** CB-7: each failure gets five seconds, even when the same request fails twice. */
export function useComposerNotice<T>(isError: (notice: T) => boolean) {
  const [notice, setNotice] = useState<T | null>(null);
  const error = notice !== null && isError(notice);

  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => {
      setNotice((current) => current === notice ? null : current);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [error, notice]);

  return { notice, setNotice, error };
}
