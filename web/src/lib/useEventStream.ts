import { useEffect, useRef } from 'react';

/**
 * A live EventSource that is only connected while the tab is visible.
 *
 * Browsers allow ~6 connections per host over HTTP/1.1, and every EventSource holds one
 * for as long as it is open. With several Kinetic tabs open, background tabs used to use
 * up the pool and new pages hung until a refresh. Hidden tabs now disconnect; when the
 * tab comes back the stream reconnects and `onResume` refetches whatever was missed.
 *
 * Transient errors let EventSource reconnect natively (calling `onResume` once back open).
 * Fatal errors where EventSource transitions to CLOSED close the stream and notify once,
 * allowing a fresh retry on visibility restore.
 */
export function useEventStream(
  url: string | null,
  onMessage: (data: any) => void,
  onResume?: () => void,
  onError?: () => void,
) {
  const handlers = useRef({ onMessage, onResume, onError });
  handlers.current = { onMessage, onResume, onError };

  useEffect(() => {
    if (!url) return;
    let es: EventSource | null = null;
    let wasHidden = false;
    let disconnected = false;

    const close = () => {
      const current = es;
      es = null;
      disconnected = false;
      current?.close();
    };

    const open = () => {
      if (es) return;
      const source = new EventSource(url);
      es = source;
      source.onopen = () => {
        if (es !== source) return;
        if (disconnected) {
          disconnected = false;
          handlers.current.onResume?.();
        }
      };
      source.onmessage = (m) => {
        if (es !== source) return;
        let data: unknown;
        try { data = JSON.parse(m.data); } catch { return; }
        handlers.current.onMessage(data);
      };
      source.onerror = () => {
        if (es !== source) return;
        if (source.readyState === EventSource.CLOSED) {
          close();
          (handlers.current.onError ?? handlers.current.onResume)?.();
          return;
        }
        disconnected = true;
      };
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        close();
        wasHidden = true;
        return;
      }
      open();
      if (wasHidden) {
        wasHidden = false;
        handlers.current.onResume?.();
      }
    };

    if (document.visibilityState !== 'hidden') open();
    else wasHidden = true;
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      close();
    };
  }, [url]);
}
