import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import useSingleModelAccess from '~/hooks/Endpoint/useSingleModelAccess';
import { DEFAULT_APP_TITLE } from '~/utils/documentTitle';
import { useGetStartupConfig } from '~/data-provider';

const SingleModelLabelContext = createContext<string | undefined>(undefined);

/**
 * Resolves the single-model label once for every message row beneath it, so the model catalog is
 * not read per rendered message. A multi-model viewer, or one whose catalog is not settled yet,
 * receives `undefined` and keeps the ordinary sender label.
 */
export function SingleModelLabelProvider({ children }: { children: ReactNode }) {
  const singleModel = useSingleModelAccess();
  const { data: startupConfig } = useGetStartupConfig();
  const label = singleModel ? startupConfig?.appTitle?.trim() || DEFAULT_APP_TITLE : undefined;
  return (
    <SingleModelLabelContext.Provider value={label}>{children}</SingleModelLabelContext.Provider>
  );
}

/** The product name when the viewer can access exactly one model, otherwise `undefined`. */
export function useSingleModelLabel(): string | undefined {
  return useContext(SingleModelLabelContext);
}
