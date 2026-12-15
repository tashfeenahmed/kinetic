import { buildAiSetupUrl, useTransientDraft } from '../../lib/promptDraft.ts';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUp, BookOpen, ChevronDown, ChevronRight, ExternalLink, Globe, Hand, PanelLeftClose, PanelLeft,
  Plus, Search, ShieldAlert, Square, Table2, Trash2, Wrench, X,
} from 'lucide-react';
import { api, errorMessage } from '../../lib/api.ts';
import { useAuth } from '../../lib/auth.tsx';
import { useEventStream } from '../../lib/useEventStream.ts';
import { fmtRelative } from '../../lib/format.ts';
import { Button, Shimmer, cx, useUi } from '../../components/ui.tsx';
import { stepLabel } from './labels.ts';
import { Markdown } from './Markdown.tsx';
import type { AgentConfig, AgentMessage, AgentSession } from './types.ts';

const STARTERS = [
  'Find 50 Irish POS companies and their CEO emails',
  'Build a table of SaaS companies hiring SDRs in the UK',
  'Draft a 3-step campaign for my latest table',
  'Fill in my Knowledge Hub from my website',
  'Summarise unread replies in my inbox',
];

function readHistoryPref() {
  try { return localStorage.getItem('k:agent-history') !== 'closed'; } catch { return true; }
}

function writeHistoryPref(open: boolean) {
  try { localStorage.setItem('k:agent-history', open ? 'open' : 'closed'); } catch { /* private mode */ }
}

export function useAgentConfig() {
  return useQuery({
    queryKey: ['agent-config'],
    queryFn: () => api.get('/api/agent/config').then((r) => r.data as AgentConfig),
    staleTime: 60_000,
    refetchOnMount: 'always',
  });
}

/** Chat history (left on desktop, slide-over drawer on mobile) + conversation. */
export function AgentChat({ sessionId }: { sessionId: number | null }) {
  const [historyOpen, setHistoryOpen] = useState(readHistoryPref);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  const toggleHistory = () => setHistoryOpen((o) => { writeHistoryPref(!o); return !o; });
  const openMobileHistory = () => setMobileHistoryOpen(true);
  const closeMobileHistory = () => setMobileHistoryOpen(false);

  useEffect(() => { setMobileHistoryOpen(false); }, [sessionId]);

  useEffect(() => {
    if (!mobileHistoryOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileHistoryOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileHistoryOpen]);

  return (
    <div className="flex min-h-0 flex-1 gap-3 overflow-x-hidden px-3 pb-3 sm:px-4 sm:pb-4">
      {historyOpen && (
        <div className="hidden md:flex">
          <History sessionId={sessionId} onClose={toggleHistory} />
        </div>
      )}
      {mobileHistoryOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-slate-900/30 md:hidden"
          onMouseDown={(e) => { if (e.target === e.currentTarget) closeMobileHistory(); }}
        >
          <div role="dialog" aria-modal="true" aria-label="Chat history" className="flex h-full w-[280px] max-w-[85vw]">
            <History sessionId={sessionId} onClose={closeMobileHistory} onNavigate={closeMobileHistory} mobile />
          </div>
          <button
            type="button"
            className="m-3 h-fit rounded-[13px] bg-white p-1.5 text-zinc-700"
            onClick={closeMobileHistory}
            aria-label="Close chat history"
          >
            <X className="size-5" />
          </button>
        </div>
      )}
      <div className="panel-card flex min-w-0 flex-1 flex-col overflow-x-hidden rounded-[23px] bg-white">
        {sessionId
          ? <Conversation key={sessionId} sessionId={sessionId} historyOpen={historyOpen} toggleHistory={toggleHistory} openMobileHistory={openMobileHistory} />
          : <NewChat historyOpen={historyOpen} toggleHistory={toggleHistory} openMobileHistory={openMobileHistory} />}
      </div>
    </div>
  );
}

function History({ sessionId, onClose, onNavigate, mobile }: { sessionId: number | null; onClose: () => void; onNavigate?: () => void; mobile?: boolean }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const { confirm, toast } = useUi();
  const sessions = useQuery({ queryKey: ['agent-sessions'], queryFn: () => api.get('/api/agent/sessions').then((r) => r.data as AgentSession[]), refetchInterval: 15_000 });
  const remove = async (s: AgentSession) => {
    if (isViewer) return;
    if (!(await confirm({ title: `Delete “${s.title}”?`, message: 'The conversation is deleted. Tables and campaigns it created are kept.', confirmLabel: 'Delete chat', danger: true }))) return;
    try {
      await api.del(`/api/agent/sessions/${s.id}`);
      await qc.invalidateQueries({ queryKey: ['agent-sessions'] });
      if (s.id === sessionId) navigate('/agent');
    } catch (e) { toast(errorMessage(e), 'error'); }
  };
  return (
    <aside className={cx('panel-card flex h-full shrink-0 flex-col bg-white', mobile ? 'w-full' : 'w-[252px] rounded-[23px]')}>
      <div className="flex items-center gap-1.5 px-3 pb-2 pt-3">
        {!isViewer ? (
          <button
            type="button"
            onClick={() => { navigate('/agent'); onNavigate?.(); }}
            className="flex h-9 flex-1 items-center gap-2 rounded-[13px] bg-[#f2f3f5] px-3 text-[13px] font-medium text-zinc-800 transition-colors hover:bg-[#e4e6ec]"
          >
            <Plus className="size-4" /> New chat
          </button>
        ) : (
          <span className="flex-1 px-2 text-[13px] font-semibold text-zinc-800">Chat history</span>
        )}
        <button type="button" onClick={onClose} className="rounded-[11px] p-1.5 text-zinc-500 transition-colors hover:bg-[#f2f3f5] hover:text-zinc-900" title="Hide chat history" aria-label="Hide chat history"><PanelLeftClose className="size-4" /></button>
      </div>
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2.5 pb-3 scroll-thin">
        {sessions.data?.length === 0 && <p className="px-2.5 py-2 text-[12.5px] text-zinc-400">No chats yet</p>}
        {sessions.data?.map((s) => (
          <div key={s.id} className={cx('group flex items-center rounded-[13px] transition-colors', s.id === sessionId ? 'bg-[#e8edff]' : 'hover:bg-[#f2f3f5]')}>
            <Link to={`/agent/${s.id}`} onClick={onNavigate} className="min-w-0 flex-1 px-2.5 py-2">
              <div className="flex items-center gap-1.5">
                {s.status === 'waiting' && <Hand className="size-3 shrink-0 text-amber-500" />}
                <span className={cx('truncate text-[13px]', s.id === sessionId ? 'font-semibold text-[#243fcb]' : 'font-medium text-zinc-800')}>{s.status === 'running' ? <Shimmer>{s.title}</Shimmer> : s.title}</span>
              </div>
              <div className={cx('text-[11.5px]', s.id === sessionId ? 'text-[#3149c4]/80' : 'text-zinc-400')}>{fmtRelative(s.updated_at)}</div>
            </Link>
            {!isViewer && (
              <button
                type="button"
                onClick={() => remove(s)}
                className={cx('mr-1.5 rounded-[9px] p-1 text-zinc-400 hover:bg-white/80 hover:text-red-600', mobile ? 'block' : 'hidden group-hover:block')}
                title="Delete chat"
                aria-label="Delete chat"
              >
                <Trash2 className="size-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    </aside>
  );
}

function TopBar({ title, historyOpen, toggleHistory, openMobileHistory, right }: {
  title: string; historyOpen: boolean; toggleHistory: () => void; openMobileHistory: () => void; right?: ReactNode;
}) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-2 px-4">
      <button type="button" onClick={openMobileHistory} className="rounded-[11px] p-1.5 text-zinc-500 transition-colors hover:bg-[#f2f3f5] hover:text-zinc-900 md:hidden" title="Chat history" aria-label="Open chat history">
        <PanelLeft className="size-4" />
      </button>
      {!historyOpen && (
        <button type="button" onClick={toggleHistory} className="hidden rounded-[11px] p-1.5 text-zinc-500 transition-colors hover:bg-[#f2f3f5] hover:text-zinc-900 md:inline-flex" title="Show chat history" aria-label="Show chat history">
          <PanelLeft className="size-4" />
        </button>
      )}
      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-zinc-900">{title}</span>
      {right}
    </div>
  );
}

function NewChat({ historyOpen, toggleHistory, openMobileHistory }: { historyOpen: boolean; toggleHistory: () => void; openMobileHistory: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const { toast } = useUi();
  const config = useAgentConfig();
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const draftKey = me ? `${me.id}:${me.current_workspace_id}:new` : null;
  const [text, setText, clearDraft] = useTransientDraft(draftKey);

  const connectAiTo = buildAiSetupUrl(location.pathname, location.search);
  const noAi = config.data != null && !config.data.aiReady;
  const configLoaded = config.data != null;

  const start = async (prompt: string) => {
    const trimmed = prompt.trim();
    if (isViewer || busy || !configLoaded) return;
    if (!config.data?.aiReady) {
      if (trimmed) setText(trimmed);
      navigate(connectAiTo);
      return;
    }
    if (!trimmed) return;
    setBusy(true);
    try {
      const r = await api.post('/api/agent/sessions', { message: trimmed, model: model || null });
      clearDraft();
      await qc.invalidateQueries({ queryKey: ['agent-sessions'] });
      navigate(`/agent/${r.data.id}`);
    } catch (e) { toast(errorMessage(e), 'error'); setBusy(false); }
  };

  if (isViewer) {
    return (
      <>
        <TopBar title="Agent" historyOpen={historyOpen} toggleHistory={toggleHistory} openMobileHistory={openMobileHistory} />
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-10 text-center">
          <div className="w-full max-w-[440px]">
            <h1 className="text-[18px] font-semibold tracking-tight text-zinc-900">Read-only access</h1>
            <p className="mt-1.5 text-[13.5px] text-zinc-500">Viewers can open existing conversations from chat history, but cannot start new agent chats.</p>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <TopBar title="New chat" historyOpen={historyOpen} toggleHistory={toggleHistory} openMobileHistory={openMobileHistory} />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-3 py-6 sm:px-4 sm:py-10">
        <div className="w-full max-w-[680px]">
          <div className="mb-6 text-center">
            <h1 className="text-[24px] font-bold tracking-[-0.03em] text-zinc-900">What should we build?</h1>
          </div>
          {noAi && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[13px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] text-amber-900">
              <span className="min-w-0 flex-1">
                Add an OpenRouter key (or a local model URL) to use the agent.{text.trim() ? ' Your prompt will be here when you return.' : ''}
              </span>
            </div>
          )}
          <Composer
            text={text}
            onTextChange={setText}
            onSend={start}
            busy={busy}
            model={model}
            setModel={setModel}
            config={config.data}
            noAi={noAi}
            connectAiTo={connectAiTo}
            autoFocus
          />
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {STARTERS.map((s) => (
              <button
                key={s}
                type="button"
                disabled={busy || !configLoaded}
                onClick={() => void start(s)}
                className="max-w-full rounded-full bg-[#f2f3f5] px-3.5 py-1.5 text-center text-[12.5px] font-medium text-zinc-700 transition-colors hover:bg-[#e4e6ec] hover:text-zinc-900 disabled:opacity-50"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function Composer({ text, onTextChange, onSend, onStop, busy, running, model, setModel, config, noAi, connectAiTo, autoFocus, placeholder }: {
  text: string; onTextChange: (v: string) => void;
  onSend: (text: string) => void | Promise<void>; onStop?: () => void; busy?: boolean; running?: boolean;
  model: string; setModel: (m: string) => void; config?: AgentConfig; noAi?: boolean; connectAiTo?: string;
  autoFocus?: boolean; placeholder?: string;
}) {
  const navigate = useNavigate();
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);
  const send = () => {
    if (busy || running) return;
    if (noAi && connectAiTo) {
      navigate(connectAiTo);
      return;
    }
    if (!config?.aiReady) return;
    const t = text.trim();
    if (!t) return;
    void onSend(t);
  };
  const defaultLabel = config ? `Default · ${config.defaultModel.split('/').pop()}` : 'Default model';
  return (
    <div className="rounded-[18px] bg-[#f2f3f5] transition-shadow focus-within:ring-2 focus-within:ring-[#354fe7]/25">
      <textarea
        ref={ref} rows={2} value={text} autoFocus={autoFocus} onChange={(e) => onTextChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
        placeholder={placeholder ?? 'Ask the agent to build, enrich, find or draft…'}
        className="block w-full resize-none rounded-t-[18px] bg-transparent px-4 pt-3.5 text-[14px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none"
      />
      <div className="flex items-center justify-between gap-2 px-3 pb-3 pt-1.5">
        <div className="relative flex min-w-0 flex-1 items-center sm:flex-initial">
          <select value={model} onChange={(e) => setModel(e.target.value)} title="Model for this chat"
            className="h-8 w-full min-w-0 max-w-[220px] appearance-none truncate rounded-[11px] border border-transparent bg-white pl-2.5 pr-7 py-0 text-[12px] font-medium leading-8 text-zinc-700 transition-colors hover:bg-slate-50 focus:outline-none">
            <option value="">{defaultLabel}</option>
            {config?.models.slice(0, 60).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            {model && !config?.models.some((m) => m.id === model) && <option value={model}>{model}</option>}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3.5 -translate-y-1/2 text-zinc-500" />
        </div>
        {running ? (
          <button type="button" onClick={onStop} className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-[#354fe7] text-white transition-colors hover:bg-[#243dce]" title="Stop" aria-label="Stop"><Square className="size-3.5 fill-current" /></button>
        ) : noAi && connectAiTo ? (
          <Link to={connectAiTo} className="inline-flex h-9 shrink-0 items-center justify-center rounded-[11px] bg-[#354fe7] px-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#243dce]">
            Connect AI
          </Link>
        ) : (
          <button type="button" onClick={send} disabled={!text.trim() || busy || !config?.aiReady} className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-[#354fe7] text-white transition-colors hover:bg-[#243dce] disabled:cursor-not-allowed disabled:opacity-40" title="Send (Enter)" aria-label="Send">
            <ArrowUp className="size-4" />
          </button>
        )}
      </div>
    </div>
  );
}

function useSessionStream(sessionId: number) {
  const qc = useQueryClient();
  // Connected only while the tab is visible (see useEventStream); coming back refetches the chat.
  useEventStream(`/api/agent/sessions/${sessionId}/events`, (e) => {
    qc.setQueryData<AgentSession>(['agent-session', sessionId], (old) => {
      if (!old) return old;
      if (e.type === 'session') return { ...old, ...e.data, messages: old.messages };
      if (e.type === 'message') {
        const msgs = old.messages ?? [];
        const i = msgs.findIndex((m) => m.id === e.data.id);
        return { ...old, messages: i >= 0 ? msgs.map((m) => (m.id === e.data.id ? e.data : m)) : [...msgs, e.data].sort((a, b) => a.id - b.id) };
      }
      return old;
    });
    if (e.type === 'session') {
      void qc.invalidateQueries({ queryKey: ['agent-sessions'] });
      if (e.data.status !== 'running') void qc.invalidateQueries({ queryKey: ['gtm-tables'] }); // new tables show in the sidebar
    }
  }, () => { void qc.invalidateQueries({ queryKey: ['agent-session', sessionId] }); });
}

function Conversation({ sessionId, historyOpen, toggleHistory, openMobileHistory }: {
  sessionId: number; historyOpen: boolean; toggleHistory: () => void; openMobileHistory: () => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const { toast } = useUi();
  const config = useAgentConfig();
  const q = useQuery({ queryKey: ['agent-session', sessionId], queryFn: () => api.get(`/api/agent/sessions/${sessionId}`).then((r) => r.data as AgentSession) });
  useSessionStream(sessionId);
  const s = q.data;
  const [model, setModel] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const draftKey = me ? `${me.id}:${me.current_workspace_id}:session:${sessionId}` : null;
  const [text, setText, clearDraft] = useTransientDraft(draftKey);
  const chosenModel = model ?? s?.model ?? '';
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const messages = s?.messages ?? [];
  const running = s?.status === 'running';

  const connectAiTo = buildAiSetupUrl(location.pathname, location.search);
  const noAi = config.data != null && !config.data.aiReady;

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, messages.at(-1)?.status, running]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['agent-session', sessionId] });
  const send = async (content: string) => {
    if (isViewer || sending || !config.data) return;
    if (!config.data.aiReady) {
      if (content.trim()) setText(content);
      navigate(connectAiTo);
      return;
    }
    stick.current = true;
    setSending(true);
    try {
      await api.post(`/api/agent/sessions/${sessionId}/messages`, { content, model: chosenModel || null });
      clearDraft();
      await refresh();
    } catch (e) { toast(errorMessage(e), 'error'); } finally { setSending(false); }
  };
  const stop = async () => {
    if (isViewer) return;
    try { await api.post(`/api/agent/sessions/${sessionId}/stop`); await refresh(); } catch (e) { toast(errorMessage(e), 'error'); }
  };
  const answer = async (messageId: number, body: { answer?: string; approve?: boolean }) => {
    if (isViewer) return;
    stick.current = true;
    try { await api.post(`/api/agent/sessions/${sessionId}/answer`, { message_id: messageId, ...body }); await refresh(); } catch (e) { toast(errorMessage(e), 'error'); }
  };

  const items = useMemo(() => groupMessages(messages), [messages]);
  const lastTool = messages.at(-1);
  const thinking = running && !(lastTool?.role === 'tool' && lastTool.status === 'running');

  if (q.isError) return (
    <>
      <TopBar title="Chat" historyOpen={historyOpen} toggleHistory={toggleHistory} openMobileHistory={openMobileHistory} />
      <div className="p-8 text-[13.5px] text-zinc-500">
        This chat could not be loaded.{!isViewer && <> <Link to="/agent" className="text-brand-600">Start a new one</Link>.</>}
      </div>
    </>
  );

  return (
    <>
      <TopBar title={s?.title ?? 'Loading…'} historyOpen={historyOpen} toggleHistory={toggleHistory} openMobileHistory={openMobileHistory}
        right={s && <span className="hidden shrink-0 text-[11.5px] text-zinc-400 sm:inline" title={`${s.usage.prompt_tokens.toLocaleString()} prompt + ${s.usage.completion_tokens.toLocaleString()} completion tokens`}>
          {(s.usage.prompt_tokens + s.usage.completion_tokens).toLocaleString()} tokens{s.usage.cost_usd > 0 ? ` · $${s.usage.cost_usd.toFixed(s.usage.cost_usd < 0.1 ? 4 : 2)}` : ''}
        </span>} />
      <div ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto w-full max-w-[760px] px-3 py-6 sm:px-4">
          {items.map((it) => it.kind === 'user'
            ? <div key={it.msg.id} className="mb-5 flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap break-words rounded-[18px] rounded-br-[6px] bg-[#f2f3f5] px-4 py-2.5 text-[13.5px] text-zinc-900">{it.msg.content}</div></div>
            : <AssistantTurn key={it.key} messages={it.msgs} onAnswer={answer} readOnly={isViewer} />)}
          {thinking && <div className="py-1 text-[13px]"><Shimmer>Thinking…</Shimmer></div>}
          {s?.status === 'error' && s.error && !messages.at(-1)?.meta?.error && <div className="mt-2 rounded-[13px] bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700">{s.error}</div>}
        </div>
      </div>
      {!isViewer && (
        <div className="shrink-0 px-3 pb-3 sm:px-4 sm:pb-4">
          <div className="mx-auto w-full max-w-[760px]">
            {noAi && (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[13px] border border-amber-200 bg-amber-50 px-3.5 py-2 text-[12.5px] text-amber-900">
                <span className="min-w-0 flex-1">Connect an AI key to continue this chat.{text.trim() ? ' Your message will be here when you return.' : ''}</span>
              </div>
            )}
            <Composer
              text={text}
              onTextChange={setText}
              onSend={send}
              onStop={stop}
              busy={sending}
              running={running}
              model={chosenModel}
              setModel={setModel}
              config={config.data}
              noAi={noAi}
              connectAiTo={connectAiTo}
              placeholder={s?.status === 'waiting' ? 'Answer above, or type to move on…' : undefined}
            />
          </div>
        </div>
      )}
    </>
  );
}

type Item = { kind: 'user'; msg: AgentMessage } | { kind: 'agent'; key: string; msgs: AgentMessage[] };

/** User messages stand alone; everything the agent does until the next user message is one turn. */
function groupMessages(msgs: AgentMessage[]): Item[] {
  const out: Item[] = [];
  for (const m of msgs) {
    if (m.role === 'user') { out.push({ kind: 'user', msg: m }); continue; }
    const last = out.at(-1);
    if (last?.kind === 'agent') last.msgs.push(m);
    else out.push({ kind: 'agent', key: `a${m.id}`, msgs: [m] });
  }
  return out;
}

function AssistantTurn({ messages, onAnswer, readOnly }: { messages: AgentMessage[]; onAnswer: (id: number, b: { answer?: string; approve?: boolean }) => Promise<void>; readOnly?: boolean }) {
  return (
    <div className="mb-5 flex flex-col gap-1">
      {messages.map((m) => {
        if (m.role === 'assistant') return m.content.trim()
          ? <div key={m.id} className={cx('py-0.5', m.meta?.error && 'text-red-700')}><Markdown text={m.content} /></div>
          : null;
        if (m.status === 'waiting' && m.meta.pause) return <PauseCard key={m.id} msg={m} onAnswer={onAnswer} readOnly={readOnly} />;
        return <ToolStep key={m.id} msg={m} />;
      })}
    </div>
  );
}

const TOOL_ICON: Record<string, typeof Wrench> = { load_skill: BookOpen, knowledge: BookOpen, web_search: Search, fetch_page: Globe, find_endpoints: Search, api: Table2, ask_user: Hand };

function ToolStep({ msg }: { msg: AgentMessage }) {
  const [open, setOpen] = useState(false);
  const Icon = TOOL_ICON[msg.tool_name ?? ''] ?? Wrench;
  const label = stepLabel(msg);
  const pause = msg.meta.pause;
  const running = msg.status === 'running';
  return (
    <div className="group">
      <div className="flex min-h-7 items-center gap-2 text-[12.5px]">
        <button onClick={() => setOpen((o) => !o)} className="flex min-w-0 items-center gap-2 rounded-md py-0.5 pr-1.5 text-left text-zinc-500 hover:text-zinc-800">
          <Icon className={cx('size-3.5 shrink-0', msg.status === 'failed' ? 'text-red-400' : 'text-zinc-400')} strokeWidth={1.75} />
          {running ? <Shimmer className="truncate">{label}</Shimmer>
            : <span className={cx('truncate', msg.status === 'failed' && 'text-red-600/90', msg.status === 'waiting' && 'text-amber-700', msg.status === 'skipped' && 'text-zinc-400')}>{label}</span>}
          {open ? <ChevronDown className="size-3 shrink-0 opacity-60" /> : <ChevronRight className="size-3 shrink-0 opacity-0 group-hover:opacity-60" />}
        </button>
        {msg.meta.links?.map((l) => (
          <Link key={l.to} to={l.to} className="inline-flex shrink-0 items-center gap-1 rounded-[9px] bg-[#f2f3f5] px-2 py-0.5 text-[11.5px] font-medium text-zinc-700 transition-colors hover:bg-[#e4e6ec]">
            {l.label}<ExternalLink className="size-3" />
          </Link>
        ))}
        {msg.meta.decision && <span className="text-[11.5px] text-zinc-400">{msg.meta.decision === 'approved' ? 'Approved by you' : 'Declined by you'}</span>}
        {pause?.type === 'question' && msg.meta.answer && <span className="truncate text-[11.5px] text-zinc-400">“{msg.meta.answer}”</span>}
      </div>
      {open && (
        <div className="mb-1 ml-[22px] mt-0.5 space-y-1.5 rounded-[13px] bg-[#f2f3f5] p-3">
          {pause?.type === 'question' && <div className="text-[12.5px] text-zinc-700">{pause.question}</div>}
          {msg.tool_args && Object.keys(msg.tool_args).length > 0 && <Pre label="Input" text={JSON.stringify(msg.tool_args, null, 2)} />}
          {msg.content && <Pre label="Result" text={msg.content} />}
        </div>
      )}
    </div>
  );
}

function Pre({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <div className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-zinc-400">{label}</div>
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all font-mono text-[11.5px] leading-snug text-zinc-700 scroll-thin">{text.length > 8000 ? `${text.slice(0, 8000)}…` : text}</pre>
    </div>
  );
}

function PauseCard({ msg, onAnswer, readOnly }: { msg: AgentMessage; onAnswer: (id: number, b: { answer?: string; approve?: boolean }) => Promise<void>; readOnly?: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const pause = msg.meta.pause!;
  const go = async (b: { answer?: string; approve?: boolean }) => {
    if (readOnly) return;
    setBusy(true);
    try { await onAnswer(msg.id, b); } finally { setBusy(false); }
  };

  if (pause.type === 'approval') {
    const r = pause.request;
    const body = r.body !== undefined ? JSON.stringify(r.body, null, 2) : '';
    return (
      <div className="my-1.5 rounded-[17px] border border-amber-200 bg-amber-50/70 p-3.5 [--control:white]">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-zinc-900">Approve this action?</div>
            <div className="text-[12.5px] text-zinc-600">{pause.reason}</div>
            <div className="mt-1.5 break-all font-mono text-[12px] text-zinc-800">{r.method} {r.path}{r.query ? `?${new URLSearchParams(r.query as any).toString()}` : ''}</div>
            {body && body !== '{}' && <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded-[11px] bg-white/80 p-2.5 font-mono text-[11.5px] text-zinc-700 ring-1 ring-amber-100 scroll-thin">{body.length > 3000 ? `${body.slice(0, 3000)}…` : body}</pre>}
            {readOnly ? (
              <p className="mt-2 text-[12px] text-zinc-500">Waiting for an editor or admin to respond.</p>
            ) : (
              <div className="mt-2.5 flex gap-2">
                <Button size="sm" variant="primary" loading={busy} onClick={() => go({ approve: true })}>Approve</Button>
                <Button size="sm" disabled={busy} onClick={() => go({ approve: false })}>Decline</Button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="my-1.5 rounded-[17px] bg-[#f2f3f5] p-3.5 [--control:white]">
      <div className="flex items-start gap-2">
        <Hand className="mt-0.5 size-4 shrink-0 text-zinc-500" />
        <div className="min-w-0 flex-1">
          <div className="whitespace-pre-wrap text-[13.5px] text-zinc-900">{pause.question}</div>
          {readOnly ? (
            <p className="mt-2 text-[12px] text-zinc-500">Waiting for an editor or admin to respond.</p>
          ) : (
            <>
              {pause.options.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {pause.options.map((o) => <Button key={o} size="sm" disabled={busy} onClick={() => go({ answer: o })}>{o}</Button>)}
                </div>
              )}
              <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void go({ answer: text.trim() }); }}>
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder={pause.options.length ? 'Or type an answer…' : 'Type your answer…'}
                  className="h-8 min-w-0 flex-1 rounded-[13px] border-0 bg-white px-3 text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#354fe7]" />
                <Button size="sm" type="submit" variant="primary" disabled={!text.trim()} loading={busy}>Reply</Button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
