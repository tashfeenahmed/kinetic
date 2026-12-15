import { useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../lib/api.ts';
import { useUi } from '../../components/ui.tsx';
import type { Step } from './types.ts';

export interface SequenceDraftEntry {
  steps: Step[];
  si: number;
  vi: number;
  dirty: boolean;
}

/**
 * In-memory working drafts for sequence edits, scoped by user / workspace / campaign.
 * Never persisted to storage or auto-saved to the server; cleared only on explicit discard or save.
 */
const drafts = new Map<string, SequenceDraftEntry>();
const saving = new Map<string, Step[]>();
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

if (typeof window !== 'undefined') {
  window.addEventListener('kinetic:unauthorized', () => {
    if (drafts.size > 0 || saving.size > 0) {
      drafts.clear();
      saving.clear();
      emit();
    }
  });
}

export function sequenceDraftKey(userId: number | undefined, workspaceId: number | undefined, campaignId: number): string {
  return `${userId ?? 'anon'}:${workspaceId ?? 'ws'}:${campaignId}`;
}

export function getSequenceDraft(key: string): SequenceDraftEntry | undefined {
  return drafts.get(key);
}

export function hasDirtySequenceDraft(key: string): boolean {
  return !!drafts.get(key)?.dirty;
}

export function setSequenceDraft(key: string, entry: SequenceDraftEntry): void {
  drafts.set(key, entry);
  emit();
}

export function updateSequenceDraft(key: string, patch: Partial<SequenceDraftEntry>): void {
  const cur = drafts.get(key);
  if (!cur) return;
  drafts.set(key, { ...cur, ...patch });
  emit();
}

export function clearSequenceDraft(key: string): void {
  if (!drafts.has(key)) return;
  drafts.delete(key);
  emit();
}

/** Sequence, Review and the leave dialog share one save lock, even across a tab change. */
export function useSaveSequenceDraft(key: string, campaignId: number) {
  const qc = useQueryClient();
  const { toast } = useUi();
  const isSaving = useSyncExternalStore(subscribe, () => saving.has(key), () => false);

  async function save(onError?: (message: string) => void): Promise<boolean> {
    const draft = drafts.get(key);
    if (!draft?.dirty || saving.has(key)) return false;
    const submitted = draft.steps;
    saving.set(key, submitted);
    emit();
    try {
      const result = await api.put(`/api/campaigns/${campaignId}/sequence`, { steps: submitted });
      if (saving.get(key) !== submitted) return false;
      const queryKey = ['campaign', campaignId, 'sequence'];
      void qc.cancelQueries({ queryKey });
      qc.setQueryData(queryKey, result.data);
      void qc.invalidateQueries({ queryKey: ['campaign', campaignId], predicate: (q) => q.queryKey[2] !== 'sequence' });
      // Every edit replaces the steps array. Selection changes keep the same reference.
      if (drafts.get(key)?.steps !== submitted) {
        toast('Earlier changes saved. Your latest edits are still a draft.', 'info');
        return false;
      }
      clearSequenceDraft(key);
      toast('Sequence saved');
      return true;
    } catch (error) {
      const message = errorMessage(error);
      onError?.(message);
      toast(message, 'error');
      return false;
    } finally {
      if (saving.get(key) === submitted) {
        saving.delete(key);
        emit();
      }
    }
  }

  return { isSaving, save };
}

export function useSequenceDraft(key: string): SequenceDraftEntry | undefined {
  return useSyncExternalStore(
    subscribe,
    () => drafts.get(key),
    () => undefined,
  );
}
