import { safeReturnTo } from '../lib/returnTo.ts';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight, Building2, FileSpreadsheet, Lock, Mail, MoreHorizontal, Pencil, Pin, PinOff, Plus, Radar, Search,
  Table2, Trash2, Upload, Users, X,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { fmtNumber, fmtRelative } from '../lib/format.ts';
import { usePinnedTables } from '../lib/tablePins.ts';
import { useGtmTables } from '../gtm/lib/queries.ts';
import { Page, PageHeader } from '../components/Layout.tsx';
import {
  Alert, Badge, Button, Card, EmptyState, Field, IconButton, Input, Loading, Menu, Modal, Spinner, Table, Td, Th, cx, useUi,
} from '../components/ui.tsx';

const TABLE_TEMPLATES = [
  { id: 'company_research', icon: Building2, title: 'Research companies', desc: 'Firmographics, tech stack, open roles and an AI summary.' },
  { id: 'find_emails', icon: Mail, title: 'Find work emails', desc: 'Name + domain → verified email → LinkedIn.' },
  { id: 'signals', icon: Radar, title: 'Monitor accounts', desc: 'Hiring, news, SEC filings, tech changes — alerts on change.' },
  { id: 'people', icon: Users, title: 'Blank people list', desc: 'Name, company, domain, title, LinkedIn.' },
] as const;

type TableRow = { id: number; name: string; row_count: number; updated_at: string };

/** Searchable library of all GTM tables with pinning, recent ordering, rename and delete. */
export function TablesPage() {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { toast, confirm } = useUi();
  const tables = useGtmTables();
  const { pinnedIds, isPinned, togglePin, unpin } = usePinnedTables(me?.current_workspace_id);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'pinned'>('all');
  const [renaming, setRenaming] = useState<{ id: number; name: string } | null>(null);

  const refreshTables = () => qc.invalidateQueries({ queryKey: ['gtm-tables'] });

  const rename = useMutation({
    mutationFn: (r: { id: number; name: string }) => api.patch(`/api/gtm/tables/${r.id}`, { name: r.name.trim() }),
    onSuccess: () => {
      setRenaming(null);
      toast('Table renamed');
      void refreshTables();
    },
    onError: (e: unknown) => toast(errorMessage(e), 'error'),
  });

  const removeTable = async (t: { id: number; name: string }) => {
    if (
      !(await confirm({
        title: `Delete “${t.name}”?`,
        message: 'All rows, columns and results in this table are deleted. Leads and campaigns are not affected.',
        confirmLabel: 'Delete table',
        danger: true,
      }))
    ) {
      return;
    }
    try {
      await api.del(`/api/gtm/tables/${t.id}`);
      unpin(t.id);
      toast('Table deleted');
      await refreshTables();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  const allTables = tables.data ?? [];
  const pinnedSet = useMemo(() => new Set(pinnedIds), [pinnedIds]);
  const pinnedTables = useMemo(() => {
    const byId = new Map(allTables.map((t) => [t.id, t]));
    return pinnedIds.map((id) => byId.get(id)).filter((t): t is TableRow => !!t);
  }, [allTables, pinnedIds]);

  const filteredTables = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = filter === 'pinned' ? pinnedTables : allTables;
    const matched = q ? base.filter((t) => t.name.toLowerCase().includes(q)) : base;
    if (filter === 'pinned') return matched;
    // Keep pinned tables first, then most recently updated.
    return [...matched].sort((a, b) => {
      const ap = pinnedSet.has(a.id) ? 0 : 1;
      const bp = pinnedSet.has(b.id) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      return Date.parse(b.updated_at) - Date.parse(a.updated_at);
    });
  }, [allTables, pinnedTables, pinnedSet, query, filter]);

  const openNew = (importCsv = false) =>
    navigate(importCsv ? '/tables/new?import=1' : '/tables/new', { state: { from: '/tables' } });

  return (
    <Page>
      <PageHeader
        title="Tables"
        subtitle="Prospect lists you enrich, monitor and push into campaigns."
        actions={
          isViewer ? (
            <span className="inline-flex items-center gap-1.5 rounded-[13px] border border-amber-200 bg-amber-50 px-3.5 py-1.5 text-xs font-medium text-amber-900">
              <Lock className="size-3.5 text-amber-700" />
              Read-only · Ask a workspace admin for Editor access to create tables
            </span>
          ) : (
            <>
              <Button icon={<Upload className="size-4" />} onClick={() => openNew(true)}>Import CSV</Button>
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openNew(false)}>New table</Button>
            </>
          )
        }
      />

      {tables.isError && (
        <div className="mb-6">
          <Alert
            tone="red"
            title="Could not load tables"
            action={<Button size="sm" onClick={() => void tables.refetch()}>Retry</Button>}
          >
            {errorMessage(tables.error)}
          </Alert>
        </div>
      )}

      {pinnedTables.length > 0 && !query.trim() && filter === 'all' && (
        <div className="mb-6">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Pinned in sidebar</h2>
            <span className="text-xs text-slate-400">{pinnedTables.length} pinned</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {pinnedTables.map((t) => (
              <div
                key={t.id}
                className="panel-card group flex items-start justify-between gap-2 rounded-[23px] bg-white p-4 transition-colors hover:bg-white/90"
              >
                <Link to={`/tables/${t.id}`} className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-[11px] bg-[#eef1ff] text-[#354fe7]">
                      <Table2 className="size-4" />
                    </span>
                    <span className="truncate text-sm font-semibold text-slate-900 group-hover:text-brand-700">{t.name}</span>
                  </div>
                  <div className="mt-2 text-xs text-slate-500">
                    {fmtNumber(t.row_count)} {t.row_count === 1 ? 'row' : 'rows'} · {fmtRelative(t.updated_at)}
                  </div>
                </Link>
                <IconButton
                  label="Unpin from sidebar"
                  className="size-7 shrink-0 rounded-[9px] text-brand-600 hover:bg-[#f2f3f5] hover:text-slate-700"
                  onClick={() => togglePin(t.id)}
                >
                  <PinOff className="size-3.5" />
                </IconButton>
              </div>
            ))}
          </div>
        </div>
      )}

      <Card padded={false}>
        <div className="flex flex-col gap-3 px-4 pb-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search tables…"
              aria-label="Search tables"
              className="pl-9 pr-8"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-white/80 hover:text-slate-700"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            {pinnedTables.length > 0 && (
              <div className="inline-flex gap-0.5 rounded-[13px] bg-[#f2f3f5] p-1 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setFilter('all')}
                  className={cx('rounded-[10px] px-2.5 py-1 transition-colors', filter === 'all' ? 'bg-white font-semibold text-slate-900' : 'text-slate-600 hover:text-slate-900')}
                >
                  All ({allTables.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilter('pinned')}
                  className={cx('rounded-[10px] px-2.5 py-1 transition-colors', filter === 'pinned' ? 'bg-white font-semibold text-slate-900' : 'text-slate-600 hover:text-slate-900')}
                >
                  Pinned ({pinnedTables.length})
                </button>
              </div>
            )}
            <span className="text-xs text-slate-500">
              {filteredTables.length === allTables.length
                ? `${fmtNumber(allTables.length)} ${allTables.length === 1 ? 'table' : 'tables'}`
                : `${fmtNumber(filteredTables.length)} of ${fmtNumber(allTables.length)}`}
            </span>
          </div>
        </div>

        {tables.isLoading ? (
          <Loading />
        ) : allTables.length === 0 ? (
          <EmptyState
            icon={<Table2 className="size-5" />}
            title="No tables yet"
            description={
              isViewer
                ? 'Tables created by editors or admins in this workspace will appear here.'
                : 'Start from a blank table, import a CSV, or pick an enrichment template.'
            }
            action={
              isViewer ? undefined : (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openNew(false)}>New table</Button>
                  <Button icon={<Upload className="size-4" />} onClick={() => openNew(true)}>Import CSV</Button>
                </div>
              )
            }
          />
        ) : filteredTables.length === 0 ? (
          <EmptyState
            icon={<Search className="size-5" />}
            title="No matching tables"
            description={
              query.trim()
                ? `No tables match “${query.trim()}”.`
                : 'No tables are pinned yet. Pin tables to keep them handy in the sidebar.'
            }
            action={
              <Button onClick={() => { setQuery(''); setFilter('all'); }}>Show all tables</Button>
            }
          />
        ) : (
          <div className="px-2 pb-2 sm:px-3">
          <Table>
            <thead>
              <tr className="bg-[#f2f3f5]">
                <Th className="rounded-l-[13px]">Table</Th>
                <Th className="text-right">Rows</Th>
                <Th>Updated</Th>
                <Th className="w-24 rounded-r-[13px] text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {filteredTables.map((t) => {
                const pinned = isPinned(t.id);
                return (
                  <tr key={t.id} className="group transition-colors hover:bg-[#f2f3f5]/60">
                    <Td>
                      <div className="flex items-center gap-2.5">
                        <Table2 className={cx('size-4 shrink-0', pinned ? 'text-brand-600' : 'text-slate-400')} />
                        <Link to={`/tables/${t.id}`} className="font-medium text-slate-900 hover:text-brand-600 hover:underline">
                          {t.name}
                        </Link>
                        {pinned && <Badge tone="blue">Pinned</Badge>}
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums text-slate-600">{fmtNumber(t.row_count)}</Td>
                    <Td className="text-[13px] text-slate-500">{fmtRelative(t.updated_at)}</Td>
                    <Td className="text-right">
                      <div className="inline-flex items-center justify-end gap-0.5">
                        <IconButton
                          label={pinned ? 'Unpin from sidebar' : 'Pin to sidebar'}
                          className={cx('size-7', pinned ? 'text-brand-600' : 'text-slate-400')}
                          onClick={() => togglePin(t.id)}
                        >
                          {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                        </IconButton>
                        <Menu
                          trigger={(open) => (
                            <IconButton label={`Actions for ${t.name}`} className="size-7" onClick={open}>
                              <MoreHorizontal className="size-4" />
                            </IconButton>
                          )}
                          items={[
                            { label: 'Open table', icon: <Table2 className="size-4" />, onClick: () => navigate(`/tables/${t.id}`) },
                            {
                              label: pinned ? 'Unpin from sidebar' : 'Pin to sidebar',
                              icon: pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />,
                              onClick: () => togglePin(t.id),
                            },
                            ...(!isViewer
                              ? [
                                  'divider' as const,
                                  {
                                    label: 'Rename',
                                    icon: <Pencil className="size-4" />,
                                    onClick: () => setRenaming({ id: t.id, name: t.name }),
                                  },
                                  {
                                    label: 'Delete',
                                    icon: <Trash2 className="size-4" />,
                                    danger: true,
                                    onClick: () => void removeTable(t),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          </div>
        )}
      </Card>

      <Modal
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title="Rename table"
        size="sm"
        footer={
          <>
            <Button onClick={() => setRenaming(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={rename.isPending}
              disabled={!renaming?.name.trim()}
              onClick={() => renaming && rename.mutate(renaming)}
            >
              Rename
            </Button>
          </>
        }
      >
        <Field label="Name" className="[--control:var(--canvas)]">
          <Input
            autoFocus
            value={renaming?.name ?? ''}
            onChange={(e) => setRenaming((r) => r && { ...r, name: e.target.value })}
            onFocus={(e) => e.target.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && renaming?.name.trim()) rename.mutate(renaming);
            }}
          />
        </Field>
      </Modal>
    </Page>
  );
}

/** Unified chooser for creating a table: Blank, Import CSV (also ?import=1), or Templates. */
export function NewTablePage() {
  const { me } = useAuth();
  const isViewer = me?.role === 'viewer';
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();

  const importMode = searchParams.get('import') === '1';
  const [name, setName] = useState('');
  const [creating, setCreating] = useState<string | null>(null);
  const [err, setErr] = useState('');

  const cancel = () => {
    const stateFrom = safeReturnTo((location.state as { from?: string } | null)?.from);
    const queryFrom = safeReturnTo(searchParams.get('from'));
    const target = stateFrom ?? queryFrom;
    if (target && target.split(/[?#]/)[0] !== '/tables/new') {
      navigate(target, { replace: true });
      return;
    }
    const hasHistory = typeof window !== 'undefined' && ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0;
    if (hasHistory) {
      navigate(-1);
      return;
    }
    navigate('/tables');
  };

  async function createTable(opts: { key: string; defaultName: string; template: string; query?: string }) {
    if (creating || isViewer) return;
    setCreating(opts.key);
    setErr('');
    try {
      const tableName = name.trim() || opts.defaultName;
      const t = await api.post<{ id: number }>('/api/gtm/tables', { name: tableName, template: opts.template });
      await qc.invalidateQueries({ queryKey: ['gtm-tables'] });
      navigate(`/tables/${t.id}${opts.query ?? ''}`, { replace: true });
    } catch (e) {
      setErr(errorMessage(e));
      setCreating(null);
    }
  }

  if (isViewer) {
    return (
      <Page>
        <PageHeader
          crumbs={[{ label: 'Tables', to: '/tables' }, { label: 'New table' }]}
          title="New table"
          actions={<Button onClick={cancel}>Back</Button>}
        />
        <Card>
          <EmptyState
            icon={<Lock className="size-5" />}
            title="Read-only access"
            description="Viewers can browse existing tables and results, but cannot create new tables. Ask a workspace admin to grant you Editor or Admin access."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="primary" onClick={cancel}>Go back</Button>
                <Button onClick={() => navigate('/tables')}>All tables</Button>
              </div>
            }
          />
        </Card>
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        crumbs={[{ label: 'Tables', to: '/tables' }, { label: 'New table' }]}
        title={importMode ? 'Import a CSV into a new table' : 'New table'}
        subtitle={
          importMode
            ? 'Name your table and continue to upload a CSV, paste rows, or connect a webhook — or pick another starting point below.'
            : 'Start blank, import a CSV, or begin with a ready-made enrichment template.'
        }
        actions={<Button onClick={cancel} disabled={!!creating}>Cancel</Button>}
      />

      {err && (
        <div className="mb-6">
          <Alert tone="red" title="Could not create table">{err}</Alert>
        </div>
      )}

      <div className="mb-6 max-w-md">
        <Field label="Table name" hint="Optional — leave blank to use the default name for the option you pick.">
          <Input
            autoFocus={importMode}
            value={name}
            disabled={!!creating}
            onChange={(e) => setName(e.target.value)}
            placeholder={importMode ? 'e.g. Q2 target accounts' : 'e.g. SaaS prospects'}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && importMode && !creating) {
                void createTable({ key: 'csv', defaultName: 'CSV import', template: 'blank', query: '?import=1' });
              }
            }}
          />
        </Field>
      </div>

      <h2 className="mb-3 text-[15px] font-semibold text-slate-900">Find, import or start from scratch</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Link
          to="/#find"
          className="panel-card flex items-start gap-3.5 rounded-[23px] bg-white p-5 text-left transition-colors hover:bg-white/90"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-[#f2f3f5] text-slate-700">
            <Search className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-slate-900">Find prospects</div>
            <p className="mt-1 text-[13px] text-slate-500">
              Search startups, local businesses or open jobs in free sources. The results open as a table.
            </p>
          </div>
        </Link>

        <button
          type="button"
          disabled={!!creating}
          onClick={() => void createTable({ key: 'csv', defaultName: 'CSV import', template: 'blank', query: '?import=1' })}
          className={cx(
            'panel-card flex items-start gap-3.5 rounded-[23px] bg-white p-5 text-left transition-colors hover:bg-white/90 disabled:opacity-60',
            importMode && 'ring-2 ring-[#354fe7]/50',
          )}
        >
          <span className={cx('flex size-10 shrink-0 items-center justify-center rounded-[13px]', importMode ? 'bg-[#eef1ff] text-[#354fe7]' : 'bg-[#f2f3f5] text-slate-700')}>
            {creating === 'csv' ? <Spinner className="size-4 text-brand-600" /> : <Upload className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">Import CSV</span>
              {importMode && <Badge tone="blue">Selected</Badge>}
            </div>
            <p className="mt-1 text-[13px] text-slate-500">
              Create a table and open the CSV importer right away to map columns and load your rows.
            </p>
            {importMode && (
              <span className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand-600">
                Create table &amp; open CSV import <ArrowRight className="size-3.5" />
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          disabled={!!creating}
          onClick={() => void createTable({ key: 'blank', defaultName: 'Untitled table', template: 'blank' })}
          className="panel-card flex items-start gap-3.5 rounded-[23px] bg-white p-5 text-left transition-colors hover:bg-white/90 disabled:opacity-60"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-[#f2f3f5] text-slate-700">
            {creating === 'blank' ? <Spinner className="size-4" /> : <FileSpreadsheet className="size-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-slate-900">Blank table</div>
            <p className="mt-1 text-[13px] text-slate-500">
              Start with an empty sheet and add your own columns, enrichments, formulas or AI steps.
            </p>
          </div>
        </button>
      </div>

      <h2 className="mb-3 mt-8 text-[15px] font-semibold text-slate-900">Templates</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TABLE_TEMPLATES.map((t) => (
          <button
            key={t.id}
            type="button"
            disabled={!!creating}
            onClick={() =>
              void createTable({
                key: t.id,
                defaultName: t.title,
                template: t.id,
                query: t.id === 'signals' ? '?signals=1' : '',
              })
            }
            className="panel-card rounded-[23px] bg-white p-5 text-left transition-colors hover:bg-white/90 disabled:opacity-60"
          >
            <span className="flex size-9 items-center justify-center rounded-[11px] bg-[#f2f3f5] text-slate-700">
              {creating === t.id ? <Spinner className="size-4" /> : <t.icon className="size-4" />}
            </span>
            <div className="mt-3 text-sm font-semibold text-slate-900">{t.title}</div>
            <div className="mt-1 text-[13px] text-slate-500">{t.desc}</div>
          </button>
        ))}
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link
          to="/leads"
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          Already have leads? Open them in a table from the Leads page <ArrowRight className="size-4" />
        </Link>
        <Button onClick={cancel} disabled={!!creating}>Cancel</Button>
      </div>
    </Page>
  );
}
