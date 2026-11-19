'use client';

import { useEffect, useState } from 'react';
import { normalizeDocOrigin } from '@/shared/api-docs/install-command';

/** Preserve the server frame; instance-specific copy becomes available after mount. */
export function useDocOrigin(): string | null {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => { setOrigin(normalizeDocOrigin(window.location.origin)); }, []);
  return origin;
}
