import { createContext, useContext } from 'react';

export interface RefreshState {
  /** Goes up when a brief was written outside the screen showing it, such as by a schedule. */
  refreshKey: number;
  /** What's being written without the Today screen asking for it, such as "your scheduled brief", or null. */
  writing: string | null;
}

export const RefreshContext = createContext<RefreshState>({ refreshKey: 0, writing: null });
export const useRefresh = () => useContext(RefreshContext);
