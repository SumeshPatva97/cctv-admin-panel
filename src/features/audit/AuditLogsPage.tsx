import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ScrollText } from 'lucide-react';
import {
  Button,
  Card,
  DataTable,
  DateRangePicker,
  DescriptionItem,
  DescriptionList,
  EmptyState,
  FilterBar,
  FilterField,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  type Column,
} from '@/components/ui';
import { useListQuery } from '@/hooks/useListQuery';
import { useUserOptions } from '@/hooks/usePickerOptions';
import { qk } from '@/services/query/queryKeys';
import { useOrgTime, usePermissions } from '@/state/auth';
import type { AuditLog } from '@/types/api';

type Filter = 'from' | 'to' | 'actorUserId' | 'action' | 'entityType';

function humanizeAction(action: string): string {
  const text = action.replace(/[._]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function formatMetadata(metadata: unknown): string | null {
  if (metadata === null || metadata === undefined) return null;
  try {
    return JSON.stringify(metadata, null, 2);
  } catch {
    return String(metadata);
  }
}

function AuditDetails({ entry }: { entry: AuditLog }) {
  const orgTime = useOrgTime();
  const metadata = formatMetadata(entry.metadata);
  return (
    <div className="flex flex-col gap-4">
      <DescriptionList className="sm:grid-cols-2 lg:grid-cols-4">
        <DescriptionItem label="Time">
          {orgTime.format(entry.createdAt, 'd MMM yyyy, HH:mm:ss')} ({orgTime.timezoneLabel})
        </DescriptionItem>
        <DescriptionItem label="Action">
          <code className="font-mono text-xs">{entry.action}</code>
        </DescriptionItem>
        <DescriptionItem label="Entity id">
          {entry.entityId ? <code className="font-mono text-xs break-all">{entry.entityId}</code> : '—'}
        </DescriptionItem>
        <DescriptionItem label="Request id">
          {entry.requestId ? <code className="font-mono text-xs break-all">{entry.requestId}</code> : '—'}
        </DescriptionItem>
        <DescriptionItem label="Actor">
          {entry.actor ? `${entry.actor.fullName} (${entry.actor.email})` : 'System / not signed in'}
        </DescriptionItem>
        <DescriptionItem label="IP address">{entry.ipAddress ?? '—'}</DescriptionItem>
      </DescriptionList>
      <div>
        <p className="text-xs font-medium text-muted">Details</p>
        {metadata ? (
          <pre
            // Scrollable region: it must be focusable so keyboard users can scroll it.
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            aria-label="Audit entry details (JSON)"
            className="mt-1 max-h-72 overflow-auto rounded-control border border-border bg-surface p-3 font-mono text-xs leading-relaxed text-text"
          >
            {metadata}
          </pre>
        ) : (
          <p className="mt-1 text-sm text-muted">No additional details were recorded for this action.</p>
        )}
      </div>
    </div>
  );
}

export function AuditLogsPage() {
  const orgTime = useOrgTime();
  const { can } = usePermissions();
  const canPickActor = can('users:read');

  const list = useListQuery<AuditLog, Filter>({
    keys: qk.auditLogs,
    path: '/audit-logs',
    filters: ['from', 'to', 'actorUserId', 'action', 'entityType'],
    defaultSort: 'createdAt:desc',
    defaultPageSize: 25,
  });
  const users = useUserOptions({ enabled: canPickActor });
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const columns = useMemo<Column<AuditLog>[]>(
    () => [
      {
        id: 'expand',
        header: <span className="sr-only">Details</span>,
        className: 'w-10 pr-0',
        cell: (entry) => {
          const open = expanded.has(entry.id);
          return (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? 'Hide' : 'Show'} details for ${humanizeAction(entry.action)} at ${orgTime.dateTime(entry.createdAt)}`}
              onClick={() => toggle(entry.id)}
              className="inline-flex size-8 items-center justify-center rounded-control text-muted hover:bg-neutral-soft hover:text-text"
            >
              {open ? (
                <ChevronDown className="size-4" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-4" aria-hidden="true" />
              )}
            </button>
          );
        },
      },
      {
        id: 'time',
        header: 'Time',
        sortField: 'createdAt',
        cell: (entry) => (
          <time dateTime={entry.createdAt} className="whitespace-nowrap">
            {orgTime.dateTime(entry.createdAt)}
          </time>
        ),
      },
      {
        id: 'action',
        header: 'Action',
        rowHeader: true,
        cell: (entry) => (
          <div>
            <span>{humanizeAction(entry.action)}</span>
            <p className="font-mono text-xs font-normal text-muted">{entry.action}</p>
          </div>
        ),
      },
      {
        id: 'actor',
        header: 'Actor',
        cell: (entry) =>
          entry.actor ? (
            <div className="min-w-0">
              <span>{entry.actor.fullName}</span>
              <p className="text-xs text-muted">{entry.actor.email}</p>
            </div>
          ) : (
            <span className="text-muted">System</span>
          ),
      },
      {
        id: 'entity',
        header: 'Entity',
        className: 'hidden md:table-cell',
        cell: (entry) => (
          <div>
            <span>{entry.entityType.replace(/_/g, ' ')}</span>
            {entry.entityId && <p className="font-mono text-xs text-muted">{entry.entityId.slice(0, 8)}…</p>}
          </div>
        ),
      },
      {
        id: 'ip',
        header: 'IP address',
        className: 'hidden lg:table-cell',
        cell: (entry) => <span className="font-mono text-xs">{entry.ipAddress ?? '—'}</span>,
      },
    ],
    [expanded, orgTime],
  );

  return (
    <>
      <PageHeader
        title="Audit Logs"
        description={`A record of sign-ins and changes, newest first. Times are shown in ${orgTime.timezone.replace(/_/g, ' ')}.`}
      />

      <Card>
        <FilterBar label="Filter audit logs" hasActiveFilters={list.hasActiveFilters} onReset={list.reset}>
          <SearchInput
            label="Search"
            placeholder="Action, actor, entity or request id"
            value={list.params.q}
            onChange={list.setSearch}
          />
          <DateRangePicker
            label="Date range"
            today={orgTime.today()}
            max={orgTime.today()}
            value={{ from: list.params.filters.from, to: list.params.filters.to }}
            onChange={(range) => list.setFilters({ from: range.from, to: range.to })}
          />
          {canPickActor && (
            <FilterField label="Actor" className="md:w-56">
              {({ id }) => (
                <Select
                  id={id}
                  value={list.params.filters.actorUserId}
                  onValueChange={(value) => list.setFilter('actorUserId', value)}
                  options={[{ value: '', label: 'Anyone' }, ...users.options]}
                />
              )}
            </FilterField>
          )}
          <SearchInput
            label="Action"
            placeholder="e.g. employee.updated"
            value={list.params.filters.action}
            onChange={(value) => list.setFilter('action', value)}
            className="md:w-48"
          />
          <SearchInput
            label="Entity type"
            placeholder="e.g. employee"
            value={list.params.filters.entityType}
            onChange={(value) => list.setFilter('entityType', value)}
            className="md:w-40"
          />
        </FilterBar>

        <DataTable
          caption="Audit log entries"
          columns={columns}
          rows={list.rows}
          rowKey={(entry) => entry.id}
          isLoading={list.isInitialLoading}
          isFetching={list.isRefreshing}
          error={list.query.error}
          onRetry={() => void list.query.refetch()}
          sort={list.params.sort}
          onSortChange={list.setSort}
          renderExpanded={(entry) => (expanded.has(entry.id) ? <AuditDetails entry={entry} /> : null)}
          empty={
            list.hasActiveFilters ? (
              <EmptyState
                compact
                title="No audit entries match these filters"
                description="Widen the date range or clear the filters."
                action={
                  <Button variant="secondary" size="sm" onClick={list.reset}>
                    Clear filters
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={<ScrollText />}
                title="No audit entries yet"
                description="Sign-ins, record changes, exports and camera access are recorded here as they happen."
              />
            )
          }
        />
        <Pagination
          label="Audit log"
          meta={list.meta}
          onPageChange={list.setPage}
          onPageSizeChange={list.setPageSize}
          pageSizeOptions={[25, 50, 100]}
        />
      </Card>
    </>
  );
}
