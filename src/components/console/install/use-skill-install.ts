'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, createSkillInstallation, getSkillInstallation, listSkillInstallations,
  revokeSkillInstallation } from '@/components/console/api';
import { useAuth } from '@/components/auth/AuthProvider';
import { acceptsInstallResponse, canCopyInstallation, isPendingInstallation, remainingInstallMs }
  from '@/shared/skill-install/state';
import type { InstallInput, InstallSummary } from '@/shared/skill-install/types';
import type { MessageKey } from '@/i18n/types';

const ERRORS: Record<string, MessageKey> = {
  invalid_request: 'install.error.invalidRequest', insecure_origin: 'install.error.insecureOrigin',
  origin_mismatch: 'install.error.originMismatch', installation_expired: 'install.error.expired',
  invalid_install_ticket: 'install.error.unavailable',
  installation_unavailable: 'install.error.unavailable',
  installation_mismatch: 'install.error.unavailable', install_limit_reached: 'install.error.limit',
  installation_not_found: 'install.error.notFound', authentication_error: 'install.error.session',
  installation_failed: 'install.error.failed',
};

function errorKey(error: unknown): MessageKey {
  if (error instanceof ApiError && error.status === 401) return 'install.error.session';
  return error instanceof ApiError && error.code
    ? ERRORS[error.code] ?? 'install.error.failed' : 'install.error.failed';
}

function useInstallStore(owner: string | null) {
  const [summary, setSummary] = useState<InstallSummary | null>(null);
  const [history, setHistory] = useState<InstallSummary[]>([]);
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const secret = useRef('');
  const knownIds = useRef(new Set<string>());
  const version = useRef(0);
  const active = useRef<AbortController | null>(null);
  const anchor = useRef(0);
  const operation = useRef(false);
  const identity = useRef(owner);
  if (identity.current !== owner) {
    identity.current = owner;
    secret.current = '';
    version.current++;
    active.current?.abort();
  }
  const accept = useCallback((value: InstallSummary) => {
    setSummary(value); setUnknown(false); setError(null);
    anchor.current = performance.now(); setElapsed(0);
    if (!isPendingInstallation(value)) secret.current = '';
  }, []);
  useEffect(() => {
    setSummary(null); setHistory([]); setError(null); setUnknown(false); setBusy(false);
    operation.current = false;
    return () => { version.current++; active.current?.abort(); secret.current = ''; };
  }, [owner]);
  useEffect(() => {
    const clock = setInterval(() =>
      setElapsed(Math.max(0, performance.now()-anchor.current)), 1000);
    return () => clearInterval(clock);
  }, []);
  return { owner, summary, setSummary, history, setHistory, error, setError, busy, setBusy,
    unknown, setUnknown, elapsed, secret, knownIds, version, active, operation, identity, accept };
}
type InstallStore = ReturnType<typeof useInstallStore>;

function useInstallHistory(store: InstallStore) {
  const { owner, identity, setHistory, setError } = store;
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!owner) return;
    try {
      const records = await listSkillInstallations(signal);
      if (identity.current === owner && !signal?.aborted) { setHistory(records); return records; }
    } catch (error) {
      if (identity.current === owner && !signal?.aborted) setError(errorKey(error));
    }
  }, [owner, identity, setHistory, setError]);
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);
  return refresh;
}

function useInstallMutations(
  store: InstallStore, refresh: () => Promise<InstallSummary[] | undefined>,
) {
  async function generate(input: InstallInput) {
    if (!store.owner || store.operation.current) return null;
    if (store.summary && store.secret.current
      && canCopyInstallation(store.summary,store.elapsed)) {
      return { installation:store.summary,ticket:store.secret.current };
    }
    store.operation.current = true; store.setBusy(true); store.setError(null);
    store.knownIds.current = new Set(store.history.map((record) => record.id));
    const version = ++store.version.current;
    const controller = new AbortController(); store.active.current = controller;
    try {
      const issued = await createSkillInstallation(input,controller.signal);
      if (!acceptsInstallResponse({userId:store.identity.current,requestId:store.version.current},
        {userId:store.owner,requestId:version}) || controller.signal.aborted) return null;
      store.secret.current = issued.ticket; store.accept(issued.installation);
      await refresh(); return issued;
    } catch (error) {
      if (store.version.current === version && !controller.signal.aborted) {
        const uncertain = !(error instanceof ApiError && error.kind === 'http'
          && error.status >= 400 && error.status < 500);
        store.setError(errorKey(error)); store.setUnknown(uncertain); await refresh();
      }
      return null;
    } finally {
      if (store.version.current === version) {
        store.operation.current = false; store.setBusy(false);
      }
    }
  }
  async function revoke(id: string) {
    if (!store.owner || store.operation.current) return false;
    store.operation.current = true; store.setBusy(true); store.setError(null);
    const version = ++store.version.current;
    const controller = new AbortController(); store.active.current = controller;
    try {
      await revokeSkillInstallation(id,controller.signal);
      if (store.version.current !== version || controller.signal.aborted) return false;
      if (store.summary?.id === id) {
        store.secret.current = ''; store.accept(await getSkillInstallation(id,controller.signal));
      }
      store.setUnknown(false);
      await refresh(); return true;
    } catch (error) {
      if (store.version.current === version && !controller.signal.aborted) {
        store.setError(errorKey(error));
      }
      return false;
    } finally {
      if (store.version.current === version) {
        store.operation.current = false; store.setBusy(false);
      }
    }
  }
  return { generate, revoke };
}

function useInstallPolling(
  store: InstallStore, refresh: () => Promise<InstallSummary[] | undefined>,
) {
  const [check, setCheck] = useState(0);
  const { owner, summary, accept, version, setUnknown, secret } = store;
  const id = summary?.id;
  const pending = isPendingInstallation(summary);
  useEffect(() => {
    if (!owner || !id) return;
    let disposed = false; let inFlight = false; let failures = 0;
    const started = performance.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | null = null;
    const poll = async () => {
      if (disposed || document.hidden || inFlight) return;
      inFlight = true; const requestVersion = version.current;
      controller = new AbortController();
      let nextPending = pending;
      try {
        const next = await getSkillInstallation(id,controller.signal);
        if (disposed || requestVersion !== version.current) return;
        accept(next); failures = 0; nextPending = isPendingInstallation(next);
        if (!nextPending) { secret.current = ''; void refresh(); }
      } catch {
        if (!disposed && requestVersion === version.current && !controller.signal.aborted) {
          failures++; setUnknown(true);
        }
      } finally {
        inFlight = false;
        if (!disposed && nextPending && performance.now()-started < 600000) {
          timer = setTimeout(() => void poll(),Math.min(10000,2000*2**Math.min(failures,3)));
        }
      }
    };
    const visible = () => {
      clearTimeout(timer);
      if (document.hidden) controller?.abort(); else void poll();
    };
    document.addEventListener('visibilitychange',visible);
    if (check > 0) void poll(); else if (pending) timer = setTimeout(() => void poll(),2000);
    return () => {
      disposed = true; clearTimeout(timer); controller?.abort();
      document.removeEventListener('visibilitychange',visible);
    };
  }, [owner,id,pending,check,accept,version,setUnknown,secret,refresh]);
  return () => setCheck((value) => value+1);
}

/** Memory-only tickets, immutable server bindings and owner-scoped serial polling. */
export function useSkillInstall() {
  const auth = useAuth();
  const owner = auth.status === 'authenticated' ? auth.user?.id ?? null : null;
  const store = useInstallStore(owner);
  const refresh = useInstallHistory(store);
  const mutations = useInstallMutations(store,refresh);
  const pollAgain = useInstallPolling(store,refresh);
  const recheck = () => {
    if (store.summary) { pollAgain(); return; }
    void refresh().then((records) => {
      if (records && !records.some((record) => isPendingInstallation(record)
        && !store.knownIds.current.has(record.id))) {
        store.setUnknown(false); store.setError(null);
      }
    });
  };
  const reset = () => {
    store.version.current++; store.active.current?.abort(); store.operation.current = false;
    store.secret.current = ''; store.setSummary(null); store.setUnknown(false);
    store.setBusy(false); store.setError(null);
  };
  return { ...store, ...mutations, auth, refresh, recheck, reset,
    remaining: store.summary ? remainingInstallMs(store.summary,store.elapsed) : 0,
    canCopy: !!store.summary && !!store.secret.current
      && canCopyInstallation(store.summary,store.elapsed) };
}
export type SkillInstallModel = ReturnType<typeof useSkillInstall>;
