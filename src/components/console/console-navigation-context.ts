'use client';

import { createContext, useContext } from 'react';

interface ConsoleNavigation {
  isNavOpen: boolean;
  closeNav: () => void;
}

export const ConsoleNavigationContext = createContext<ConsoleNavigation>({
  isNavOpen: false,
  closeNav: () => undefined,
});

/** Share the shell drawer state without creating another navigation owner. */
export function useConsoleNavigation(): ConsoleNavigation {
  return useContext(ConsoleNavigationContext);
}
