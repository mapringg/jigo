import { useQueryErrorResetBoundary } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

export function useTryAgain(reset: () => void) {
  const router = useRouter();
  const failedReads = useQueryErrorResetBoundary();
  return () => {
    failedReads.reset();
    reset();
    void router.invalidate();
  };
}
