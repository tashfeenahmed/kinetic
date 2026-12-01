/** DOM helpers for fallbacks: waiting for elements, clicking and typing like a person. */
import { humanDelay, sleep } from './pacing.ts';

export function cookie(name: string): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=([^;]*)`));
  return m ? decodeURIComponent(m[1]!).replace(/^"|"$/g, '') : null;
}

export async function waitFor<T extends Element = Element>(selector: string | (() => T | null), timeoutMs = 10_000, root: ParentNode = document): Promise<T | null> {
  const find = () => (typeof selector === 'string' ? root.querySelector<T>(selector) : selector());
  const until = Date.now() + timeoutMs;
  for (;;) {
    const el = find();
    if (el) return el;
    if (Date.now() > until) return null;
    await sleep(250);
  }
}

/** A visible button/link whose text or aria-label matches. */
export function findButton(pattern: RegExp, root: ParentNode = document): HTMLElement | null {
  const els = root.querySelectorAll<HTMLElement>('button, a[role="button"], div[role="button"], span[role="button"], a');
  for (const el of els) {
    const label = `${el.getAttribute('aria-label') ?? ''} ${el.innerText ?? ''}`.trim();
    if (pattern.test(label) && el.offsetParent !== null) return el;
  }
  return null;
}

export async function humanClick(el: HTMLElement): Promise<void> {
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  await sleep(humanDelay([300, 900]));
  const r = el.getBoundingClientRect();
  const opts = { bubbles: true, cancelable: true, clientX: r.left + r.width * (0.3 + Math.random() * 0.4), clientY: r.top + r.height * (0.3 + Math.random() * 0.4) };
  el.dispatchEvent(new MouseEvent('mouseover', opts));
  await sleep(humanDelay([60, 220]));
  el.dispatchEvent(new MouseEvent('mousedown', opts));
  el.dispatchEvent(new MouseEvent('mouseup', opts));
  el.click();
  await sleep(humanDelay([400, 1100]));
}

/** Types into an input/textarea/contenteditable, one character at a time. */
export async function humanType(el: HTMLElement, text: string): Promise<void> {
  el.focus();
  const editable = el.isContentEditable;
  for (const ch of text) {
    if (editable) document.execCommand('insertText', false, ch);
    else {
      const input = el as HTMLInputElement | HTMLTextAreaElement;
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')?.set;
      setter ? setter.call(input, input.value + ch) : (input.value += ch);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await sleep(humanDelay([25, 140]));
  }
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

export const pageHtml = () => document.documentElement.outerHTML;

/** A notice at the top of the page from Kinetic (with an optional Copy button). */
export function showBanner(text: string, tone: 'info' | 'warn', copyText?: string, action?: { label: string; onClick: () => void }) {
  document.getElementById('kinetic-banner')?.remove();
  const box = document.createElement('div');
  box.id = 'kinetic-banner';
  box.setAttribute('style', `position:fixed;z-index:2147483647;left:50%;top:16px;transform:translateX(-50%);max-width:560px;width:calc(100% - 32px);padding:12px 14px;border-radius:12px;font:14px/1.45 system-ui,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.18);background:${tone === 'warn' ? '#fff7ed' : '#eff6ff'};color:#0f172a`);
  const msg = document.createElement('div');
  msg.textContent = text;
  box.append(msg);
  const row = document.createElement('div');
  row.setAttribute('style', 'display:flex;gap:8px;margin-top:8px');
  if (copyText) {
    const copy = document.createElement('button');
    copy.textContent = 'Copy reply';
    copy.setAttribute('style', 'border:0;border-radius:8px;padding:6px 12px;background:#0f172a;color:#fff;cursor:pointer;font:inherit');
    copy.onclick = () => { void navigator.clipboard.writeText(copyText).then(() => { copy.textContent = 'Copied'; }); };
    row.append(copy);
  }
  if (action) {
    const go = document.createElement('button');
    go.textContent = action.label;
    go.setAttribute('style', 'border:0;border-radius:8px;padding:6px 12px;background:#0f172a;color:#fff;cursor:pointer;font:inherit');
    go.onclick = () => { action.onClick(); box.remove(); };
    row.append(go);
  }
  const close = document.createElement('button');
  close.textContent = 'Close';
  close.setAttribute('style', 'border:0;border-radius:8px;padding:6px 12px;background:#e2e8f0;color:#0f172a;cursor:pointer;font:inherit');
  close.onclick = () => box.remove();
  row.append(close);
  box.append(row);
  document.body.append(box);
}
