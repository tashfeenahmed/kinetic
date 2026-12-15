import { useLocation, useNavigate } from 'react-router';
import { Compass } from 'lucide-react';
import { Page } from '../components/Layout.tsx';
import { Button, EmptyState } from '../components/ui.tsx';

/** Helpful recovery screen for unknown routes instead of silently redirecting Home. */
export function NotFoundPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const canGoBack = typeof window !== 'undefined' && ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;

  return (
    <Page>
      <div className="panel-card rounded-[23px] bg-white py-10">
        <EmptyState
          icon={<Compass className="size-5" />}
          title="Page not found"
          description={
            <>
              There isn&apos;t a page at{' '}
              <span className="rounded-md bg-[#f2f3f5] px-1.5 py-0.5 font-mono text-xs text-slate-800">
                {location.pathname}
              </span>
              . It may have moved or the link may be out of date.
            </>
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="primary" onClick={() => navigate('/')}>Go to Home</Button>
              <Button onClick={() => navigate('/tables')}>All tables</Button>
              {canGoBack ? (
                <Button variant="ghost" onClick={() => navigate(-1)}>Go back</Button>
              ) : (
                <Button variant="ghost" onClick={() => navigate('/help')}>Help &amp; Support</Button>
              )}
            </div>
          }
        />
      </div>
    </Page>
  );
}
