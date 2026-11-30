"use client";

import { useCallback, useState } from "react";

import { useToast } from "@/components/ui/Toast";

export const DEFAULT_ACTION_ERROR_MESSAGE = "Une erreur est survenue.";

export function actionErrorMessage(err: unknown, fallback: string = DEFAULT_ACTION_ERROR_MESSAGE): string {
  if (err instanceof Error && err.message.trim() !== "") {
    return err.message;
  }
  return fallback;
}

export function useAction(fallback: string = DEFAULT_ACTION_ERROR_MESSAGE) {
  const toast = useToast();
  const [pending, setPending] = useState(false);

  const run = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
      setPending(true);
      try {
        return await action();
      } catch (err) {
        toast.show({ message: actionErrorMessage(err, fallback), tone: "danger" });
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [toast, fallback]
  );

  return { pending, run };
}
