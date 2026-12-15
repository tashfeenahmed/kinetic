import { useState } from 'react';
import { Lock, Plus, Radio } from 'lucide-react';
import { errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { Alert, Button, Loading } from '../../components/ui.tsx';
import { JobForm } from './JobForm.tsx';
import { JobsList } from './Jobs.tsx';
import { usePhantoms } from './shared.tsx';

/** LinkedIn post monitors: scheduled jobs of the post-monitor phantom. */
export function Monitors({ onPairBrowser }: { onPairBrowser?: () => void }) {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const phantoms = usePhantoms();
  const [open, setOpen] = useState(false);
  const p = phantoms.data?.data.find((x) => x.id === 'linkedin.post_monitor') ?? null;

  if (phantoms.isLoading) return <Loading label="Loading post monitors…" />;
  if (phantoms.isError) {
    return (
      <Alert tone="red" title="Could not load post monitor configuration" action={<Button size="sm" onClick={() => void phantoms.refetch()}>Retry</Button>}>
        {errorMessage(phantoms.error)}
      </Alert>
    );
  }

  const add = isViewer ? (
    <span className="inline-flex items-center gap-1.5 rounded-[13px] bg-amber-50 px-3 py-2 text-[12.5px] font-medium text-amber-900">
      <Lock className="size-3.5 text-amber-700" />
      Read-only access
    </span>
  ) : (
    <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)} disabled={!p}>
      New post monitor
    </Button>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-[23px] bg-white p-5 sm:p-6">
        <div className="flex items-start gap-3.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-[#f2f3f5] text-[#354fe7]">
            <Radio className="size-5" />
          </span>
          <div className="text-[13.5px]">
            <div className="font-semibold text-slate-900">Watch posts, people and company pages</div>
            <p className="mt-1 max-w-2xl leading-relaxed text-slate-500">
              Kinetic checks the posts you list — and new posts from the profiles and company pages you list — on a schedule, adds new reactors and commenters to a table, fires a “LinkedIn post engager” webhook event and can alert Slack.
            </p>
          </div>
        </div>
        {add}
      </div>
      <JobsList filter={{ phantom: 'linkedin.post_monitor' }} emptyAction={isViewer ? undefined : add} />
      <JobForm
        phantom={p}
        open={open}
        onClose={() => setOpen(false)}
        onPairBrowser={onPairBrowser}
        initial={{ name: 'Post monitor', schedule: 'daily' }}
      />
    </div>
  );
}
