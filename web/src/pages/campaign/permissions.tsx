import { Eye } from 'lucide-react';
import { useAuth } from '../../lib/auth.tsx';
import { Badge, cx } from '../../components/ui.tsx';

export function useCampaignPermissions() {
  const { me } = useAuth();
  const role = me?.role ?? me?.team?.role;
  const isViewer = role === 'viewer';
  return {
    isViewer,
    canEdit: !isViewer,
    role,
  };
}

export function ReadOnlyNotice({ action = 'make changes', className }: { action?: string; className?: string }) {
  return (
    <div className={cx('inline-flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-600', className)}>
      <Badge tone="gray" className="gap-1">
        <Eye className="size-3" />
        Read-only
      </Badge>
      <span>Ask a workspace admin for editor access to {action}.</span>
    </div>
  );
}
