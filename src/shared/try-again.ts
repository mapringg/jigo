import {
  useQueryClient,
  useQueryErrorResetBoundary,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

export function useTryAgain(reset: () => void) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const failedReads = useQueryErrorResetBoundary();
  const readAnew = async () => {
    queryClient.removeQueries({
      predicate: (query) => query.getObserversCount() === 0,
    });
    await queryClient.invalidateQueries();
    failedReads.reset();
    reset();
    await router.invalidate();
  };
  return () => void readAnew();
}
