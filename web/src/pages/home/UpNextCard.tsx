import { Link } from 'react-router';
import { CheckCheck, Globe, ListChecks, MessagesSquare, Radar, RefreshCw } from 'lucide-react';
import { fmtRelative, initials } from '../../lib/format.ts';
import { Alert, Button, Loading, cx } from '../../components/ui.tsx';
import type { UpNextItem } from './types.ts';

interface UpNextCardProps {
  items: UpNextItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

const SOFT_AVATARS = [
  'bg-emerald-50 text-emerald-700',
  'bg-rose-50 text-rose-700',
  'bg-[#eef1ff] text-[#354fe7]',
  'bg-violet-50 text-violet-700',
  'bg-sky-50 text-sky-700',
  'bg-amber-50 text-amber-700',
];

function softAvatarClass(seed: string): string {
  const hash = [...seed].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return SOFT_AVATARS[hash % SOFT_AVATARS.length]!;
}

function ItemLeading({ item }: { item: UpNextItem }) {
  if (item.kind === 'reply') {
    return (
      <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold', softAvatarClass(item.avatarSeed || item.title))}>
        {initials(item.title)}
      </span>
    );
  }
  if (item.kind === 'visitor') {
    return (
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-700">
        <Globe className="size-4" strokeWidth={1.9} />
      </span>
    );
  }
  if (item.kind === 'reddit') {
    return (
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600">
        <MessagesSquare className="size-4" strokeWidth={1.9} />
      </span>
    );
  }
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#eef1ff] text-[#354fe7]">
      <Radar className="size-4" strokeWidth={1.9} />
    </span>
  );
}

export function UpNextCard({ items, loading, error, onRetry }: UpNextCardProps) {
  return (
    <section className="flex min-w-0 flex-col rounded-[23px] bg-white p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900">Up next</h2>
          <span className="inline-flex min-w-[24px] items-center justify-center rounded-full bg-[#f2f3f5] px-2 py-0.5 text-xs font-semibold text-slate-600 tabular-nums">
            {loading ? '…' : items.length}
          </span>
        </div>
        <Link
          to="/inbox"
          title="Open inbox"
          aria-label="Open inbox"
          className="inline-flex size-9 items-center justify-center rounded-[11px] text-slate-500 transition-colors hover:bg-[#f2f3f5] hover:text-slate-900"
        >
          <ListChecks className="size-[18px]" strokeWidth={1.8} />
        </Link>
      </div>

      {error && items.length === 0 ? (
        <div className="mt-4 flex flex-1 items-center">
          <Alert
            tone="red"
            title="Could not load follow-ups"
            action={
              <Button size="sm" variant="secondary" icon={<RefreshCw className="size-3.5" />} onClick={onRetry}>
                Retry
              </Button>
            }
          >
            {error}
          </Alert>
        </div>
      ) : loading ? (
        <div className="flex flex-1 items-center justify-center">
          <Loading label="Checking follow-ups…" />
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-4 py-10 text-center">
          <span className="mb-3 flex size-11 items-center justify-center rounded-full bg-[#f2f3f5] text-slate-500">
            <CheckCheck className="size-5" strokeWidth={1.8} />
          </span>
          <h3 className="text-[14.5px] font-semibold text-slate-900">All caught up</h3>
          <p className="mt-1 text-[13px] text-slate-500">No pending follow-ups right now.</p>
        </div>
      ) : (
        <ul className="mt-3 flex-1 space-y-1">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                to={item.to}
                className="flex min-h-[60px] items-center gap-3.5 rounded-[15px] px-2.5 py-2.5 transition-colors hover:bg-[#f2f3f5]/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]"
              >
                <ItemLeading item={item} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[14px] font-semibold text-slate-900">{item.title}</span>
                      {item.unread && (
                        <span className="size-1.5 shrink-0 rounded-full bg-[#354fe7]" aria-label="Unread" />
                      )}
                    </span>
                    {item.at && (
                      <span className="shrink-0 text-[12px] text-slate-400 tabular-nums">
                        {fmtRelative(item.at)}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-[13px] text-slate-500">{item.subtitle}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
