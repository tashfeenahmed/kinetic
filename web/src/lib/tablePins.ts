import { useCallback, useEffect, useState } from 'react';

const EVENT = 'kinetic:pinned-tables-changed';

function storageKey(workspaceId?: number | null) {
  return `k:pinned-tables:${workspaceId ?? 'default'}`;
}

function readPins(workspaceId?: number | null): number[] {
  try {
    const raw = localStorage.getItem(storageKey(workspaceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is number => typeof id === 'number' && Number.isFinite(id));
  } catch {
    return [];
  }
}

function writePins(workspaceId: number | null | undefined, ids: number[]) {
  try {
    localStorage.setItem(storageKey(workspaceId), JSON.stringify(ids));
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { key: storageKey(workspaceId) } }));
}

/** Workspace-scoped pinned table IDs kept in localStorage and synced across the sidebar and Tables library. */
export function usePinnedTables(workspaceId?: number | null) {
  const [pinnedIds, setPinnedIds] = useState<number[]>(() => readPins(workspaceId));

  useEffect(() => {
    setPinnedIds(readPins(workspaceId));
    const key = storageKey(workspaceId);
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ key?: string }>).detail;
      if (!detail?.key || detail.key === key) setPinnedIds(readPins(workspaceId));
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) setPinnedIds(readPins(workspaceId));
    };
    window.addEventListener(EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, [workspaceId]);

  const togglePin = useCallback(
    (id: number) => {
      const current = readPins(workspaceId);
      const next = current.includes(id) ? current.filter((x) => x !== id) : [id, ...current];
      setPinnedIds(next);
      writePins(workspaceId, next);
    },
    [workspaceId],
  );

  const unpin = useCallback(
    (id: number) => {
      const current = readPins(workspaceId);
      if (!current.includes(id)) return;
      const next = current.filter((x) => x !== id);
      setPinnedIds(next);
      writePins(workspaceId, next);
    },
    [workspaceId],
  );

  const isPinned = useCallback((id: number) => pinnedIds.includes(id), [pinnedIds]);

  return { pinnedIds, isPinned, togglePin, unpin };
}
