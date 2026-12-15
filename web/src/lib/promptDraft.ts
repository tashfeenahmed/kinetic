import { useCallback, useSyncExternalStore } from 'react';

// Each key includes the user, workspace and destination. No prompts go to local storage.
const drafts = new Map<string, string>();
const listeners = new Set<() => void>();
function notify() {
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
window.addEventListener('kinetic:unauthorized', () => {
  drafts.clear();
  notify();
});

export function useTransientDraft(key: string | null) {
  const text = useSyncExternalStore(subscribe, () => key ? drafts.get(key) ?? '' : '');
  const setText = useCallback((next: string) => {
    if (!key) return;
    if (next) drafts.set(key, next);
    else drafts.delete(key);
    notify();
  }, [key]);
  return [text, setText, () => setText('')] as const;
}

export function buildAiSetupUrl(pathname: string, search: string) {
  return `/integrations?returnTo=${encodeURIComponent(pathname + search)}#ai`;
}
