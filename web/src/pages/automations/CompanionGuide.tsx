import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Download, KeyRound } from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { Button, CopyText, Modal, cx, useUi } from '../../components/ui.tsx';
import type { CompanionStatus } from './shared.tsx';

/** A red box over a screenshot, in percent of the image (measured when the screenshots were taken). */
interface Box { x: number; y: number; w: number; h: number }

export function Shot({ src, boxes, alt, narrow }: { src: string; boxes: Box[]; alt: string; narrow?: boolean }) {
  return (
    <div className={cx('relative overflow-hidden rounded-xl bg-slate-100', narrow && 'mx-auto max-w-sm')}>
      <img src={src} alt={alt} className="block w-full" />
      {boxes.map((b, i) => (
        <span key={i} className="pointer-events-none absolute rounded-lg ring-[3px] ring-red-500 shadow-[0_0_0_6px_rgba(239,68,68,0.18)]"
          style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.h}%` }} />
      ))}
    </div>
  );
}

export const SHOTS = {
  devmode: { src: '/companion-setup/step-devmode.jpg', boxes: [{ x: 95.82, y: 1.87, w: 3.82, h: 5 }] },
  unpacked: { src: '/companion-setup/step-unpacked.jpg', boxes: [{ x: 1.64, y: 9.38, w: 12.73, h: 7.5 }] },
  loaded: { src: '/companion-setup/step-loaded.jpg', boxes: [{ x: 42.91, y: 21.72, w: 37.45, h: 26.88 }] },
  popup: { src: '/companion-setup/step-popup.jpg', boxes: [{ x: 6.05, y: 29.2, w: 36.23, h: 14 }] },
  reload: { src: '/companion-setup/step-reload.jpg', boxes: [{ x: 71.09, y: 40.47, w: 4, h: 6.88 }] },
  profile: { src: '/companion-setup/step-profile.jpg', boxes: [{ x: 50, y: 43.44, w: 16.18, h: 30.31 }] },
  pair: { src: '/companion-setup/step-pair.jpg', boxes: [{ x: 27.27, y: 23.61, w: 45.45, h: 6.56 }, { x: 27.27, y: 33.51, w: 45.45, h: 6.56 }] },
};

interface Step { title: string; body: ReactNode; shot?: ReactNode }

/**
 * Step-by-step install of the Kinetic Companion with screenshots; the place to click is boxed in red.
 * `forReddit` adds the Reddit login step (one Chrome profile per Reddit account).
 */
export function CompanionGuide({ open, onClose, forReddit, newProfile }: { open: boolean; onClose: () => void; forReddit?: boolean; newProfile?: boolean }) {
  const { toast } = useUi();
  const [i, setI] = useState(0);
  const status = useQuery({
    queryKey: ['automations', 'companion-status'],
    queryFn: () => api.get<{ data: CompanionStatus }>('/api/companion/status').then((r) => r.data),
    enabled: open, refetchInterval: open ? 4000 : false,
  });
  const [code, setCode] = useState<{ code: string; expires_at: string; kinetic_url: string } | null>(null);
  const pair = useMutation({
    mutationFn: () => api.post<{ data: { code: string; expires_at: string; kinetic_url: string } }>('/api/companion/pairing-code'),
    onSuccess: (r) => setCode(r.data),
    onError: (e) => toast(errorMessage(e), 'error'),
  });
  // Notice the new browser as soon as it pairs.
  const startDevices = useRef<number | null>(null);
  useEffect(() => { if (open && status.data && startDevices.current === null) startDevices.current = status.data.devices.length; }, [open, status.data]);
  useEffect(() => { if (!open) { setI(0); setCode(null); startDevices.current = null; } }, [open]);
  const paired = !!status.data && startDevices.current !== null && status.data.devices.length > startDevices.current;

  const s = status.data;
  const url = code?.kinetic_url ?? s?.kinetic_url ?? window.location.origin;
  const steps: Step[] = [
    ...(newProfile ? [{
      title: 'Make a Chrome profile for this account',
      body: <>
        <p>Each Reddit account lives in its own Chrome profile, the same way each sender email is its own mailbox. Open <CopyText value="chrome://profile-picker" /> in Chrome, click <b>Add</b>, and name the profile after the account (for example "Reddit: maria_builds").</p>
        <p className="mt-2 text-slate-500">Do the next steps in the new profile's window.</p>
      </>,
      shot: <Shot {...SHOTS.profile} alt="Chrome profiles, Add button" />,
    }] : []),
    {
      title: 'Download the extension',
      body: <>
        <p>Download the file, then double-click it to unzip. You get a folder called <b>kinetic-companion</b>.</p>
        <div className="mt-4">
          {s?.extension.available
            ? <div className="flex flex-wrap items-center gap-2"><a href={s.extension.download_url} download className="max-w-full"><Button variant="primary" className="h-auto min-h-9 max-w-full whitespace-normal py-1.5" icon={<Download className="size-4 shrink-0" />}>Download extension</Button></a><span className="break-all font-mono text-xs text-slate-500">kinetic-companion.zip{s.extension.version ? ` (v${s.extension.version})` : ''}</span></div>
            : <p className="text-amber-700">The extension is not built on this server yet.</p>}
        </div>
        {forReddit && <p className="mt-4 text-slate-500">Install it in the Chrome profile that is logged in to the Reddit account you will post from. For more accounts, repeat this in one Chrome profile per account.</p>}
      </>,
    },
    {
      title: 'Turn on Developer mode',
      body: <p>In Chrome, open <CopyText value="chrome://extensions" /> in a new tab. Switch on <b>Developer mode</b> at the top right.</p>,
      shot: <Shot {...SHOTS.devmode} alt="Chrome extensions page, Developer mode switch" />,
    },
    {
      title: 'Click Load unpacked',
      body: <p>Click <b>Load unpacked</b> and choose the <b>kinetic-companion</b> folder you unzipped.</p>,
      shot: <Shot {...SHOTS.unpacked} alt="Load unpacked button" />,
    },
    {
      title: 'Check it is on',
      body: <p><b>Kinetic Companion</b> now shows in the list. Keep its switch on. Leave the folder where it is: Chrome loads the extension from it.</p>,
      shot: <Shot {...SHOTS.loaded} alt="Kinetic Companion in the extensions list" />,
    },
    {
      title: 'Open the Companion',
      body: <p>Click the Kinetic icon in Chrome's toolbar (if you don't see it, click the puzzle piece first). Then click <b>Pair with Kinetic</b>.</p>,
      shot: <Shot {...SHOTS.popup} alt="Companion popup, Pair with Kinetic button" narrow />,
    },
    {
      title: 'Pair it with Kinetic',
      body: <>
        <p>Paste these two into the extension and click <b>Pair</b>. When Chrome asks, allow access to Kinetic.</p>
        <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-3 sm:p-4">
          <div className="min-w-0"><div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">Kinetic URL</div><CopyText value={url} /></div>
          <div className="min-w-0">
            <div className="mb-1 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">Pairing code</div>
            {code && Date.parse(code.expires_at) > Date.now()
              ? <div className="flex flex-wrap items-center gap-2 sm:gap-3"><span className="font-mono text-xl font-semibold tracking-[0.2em] text-slate-900 sm:text-2xl">{code.code}</span><CopyText value={code.code} /></div>
              : <Button className="h-auto min-h-9 max-w-full whitespace-normal py-1.5 text-left" icon={<KeyRound className="size-4 shrink-0" />} loading={pair.isPending} onClick={() => pair.mutate()}>{code ? 'Code expired — new code' : 'Get a pairing code'}</Button>}
          </div>
          {paired && <p className="flex items-center gap-2 font-medium text-emerald-700"><CheckCircle2 className="size-4 shrink-0" />Paired. This browser is connected.</p>}
        </div>
      </>,
      shot: <Shot {...SHOTS.pair} alt="Companion options: Kinetic URL and pairing code" />,
    },
    ...(forReddit ? [{
      title: 'Log in to Reddit',
      body: <>
        <p>In the same Chrome profile, <a className="font-medium underline" href="https://www.reddit.com/login/" target="_blank" rel="noreferrer">log in to Reddit</a> with the account you will post from. Stay logged in.</p>
        <p className="mt-3 text-slate-500">Kinetic reads Reddit in a pinned tab in the background, a few seconds per page. It never posts. Run a scan and the account shows up under Accounts.</p>
      </>,
    }] : [{
      title: 'Stay logged in',
      body: <p>Keep Chrome open and logged in to the sites you automate. The Companion works in a pinned background tab and stops on any warning page.</p>,
    }]),
  ];
  const step = steps[i]!;
  const last = i === steps.length - 1;
  return (
    <Modal open={open} onClose={onClose} size="xl" title={newProfile ? 'Add a Reddit account' : 'Set up the Kinetic Companion'} description={`Step ${i + 1} of ${steps.length}`}
      footer={<>
        {i > 0 && <Button icon={<ArrowLeft className="size-4" />} onClick={() => setI(i - 1)}>Back</Button>}
        {last ? <Button variant="primary" onClick={onClose}>Done</Button> : <Button variant="primary" onClick={() => setI(i + 1)}>Next <ArrowRight className="size-4" /></Button>}
      </>}>
      <div className="mb-4 flex gap-1.5">
        {steps.map((_, j) => <button key={j} aria-label={`Step ${j + 1}`} onClick={() => setI(j)} className={cx('h-1.5 flex-1 rounded-full', j <= i ? 'bg-slate-900' : 'bg-slate-200')} />)}
      </div>
      <h3 className="mb-2 text-[17px] font-semibold text-slate-900">{step.title}</h3>
      <div className="min-w-0 break-words text-[14px] leading-relaxed text-slate-700">{step.body}</div>
      {step.shot && <div className="mt-4">{step.shot}</div>}
    </Modal>
  );
}
