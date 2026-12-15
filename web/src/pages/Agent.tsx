import { useNavigate, useParams, useSearchParams } from 'react-router';
import { BookOpen, MessageSquare } from 'lucide-react';
import { cx } from '../components/ui.tsx';
import { AgentChat } from './agent/Chat.tsx';
import { AgentSkills } from './agent/Skills.tsx';

/** Kinetic Agent: chat that builds tables, enriches, drafts campaigns — plus its skills. */
export function AgentPage() {
  const { sessionId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const view = params.get('view') === 'skills' ? 'skills' : 'chat';
  const tab = (id: 'chat' | 'skills', label: string, Icon: typeof BookOpen) => (
    <button onClick={() => (id === 'chat' ? (view === 'chat' ? navigate('/agent') : setParams({})) : setParams({ view: 'skills' }))}
      className={cx('flex h-9 items-center gap-1.5 rounded-[13px] px-3 text-[13px] transition-colors', view === id ? 'bg-white font-semibold text-zinc-900' : 'font-medium text-zinc-600 hover:bg-white/60 hover:text-zinc-900')}>
      <Icon className="size-3.5" />{label}
    </button>
  );
  return (
    <div className="flex h-full min-h-0 flex-col bg-[#f2f3f5]">
      <div className="flex shrink-0 items-center gap-3 px-3 pb-2.5 pt-3 sm:px-4">
        <div className="flex gap-1">
          {tab('chat', 'Chat', MessageSquare)}
          {tab('skills', 'Skills', BookOpen)}
        </div>
      </div>
      {view === 'skills' ? <AgentSkills /> : <AgentChat sessionId={sessionId ? Number(sessionId) : null} />}
    </div>
  );
}
