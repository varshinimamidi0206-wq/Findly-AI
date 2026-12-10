import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Reusable auto-dismissing toast notification hook with unmount timer cleanup.
 */
export function useToast(durationMs = 4000) {
  const [toast, setToast] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (message: string) => {
      setToast(message);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setToast((prev) => (prev === message ? null : prev));
      }, durationMs);
    },
    [durationMs]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return { toast, setToast, showToast };
}
