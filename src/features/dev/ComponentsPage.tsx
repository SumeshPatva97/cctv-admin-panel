import { useState, type ReactNode } from 'react';
import { Plus, Trash2, Users } from 'lucide-react';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DateInput,
  DateRangePicker,
  Drawer,
  DropdownMenu,
  DropdownMenuItem,
  EmptyState,
  EntityStatusBadge,
  ErrorState,
  FilterBar,
  FilterField,
  FormField,
  IconButton,
  Input,
  LoadingSkeleton,
  Modal,
  PageHeader,
  Pagination,
  SearchInput,
  Select,
  StatCard,
  StatusBadge,
  Switch,
  Tabs,
  Textarea,
  Tooltip,
  toast,
  type DateRange,
} from '@/components/ui';
import { ApiError } from '@/services/api';
import { useOrgTime } from '@/state/auth';

/** Development-only gallery of the design system (`/dev/components`). Not part of production builds. */
function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} />
      <CardBody className="flex flex-wrap items-start gap-3">{children}</CardBody>
    </Card>
  );
}

const ROWS = [
  { id: '1', name: 'Elena Dsouza', status: 'ACTIVE' },
  { id: '2', name: 'Pooja Sharma', status: 'INACTIVE' },
  { id: '3', name: 'Dev Malhotra', status: 'TERMINATED' },
];

export default function ComponentsPage() {
  const orgTime = useOrgTime();
  const [select, setSelect] = useState('');
  const [checked, setChecked] = useState(true);
  const [switched, setSwitched] = useState(false);
  const [range, setRange] = useState<DateRange>({ from: '', to: '' });
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState('name:asc');

  return (
    <>
      <PageHeader title="Components" description="Design-system gallery (development only)." />
      <div className="flex flex-col gap-5">
        <Block title="Buttons">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="danger-outline">Danger outline</Button>
          <Button loading>Loading</Button>
          <Button disabled>Disabled</Button>
          <Button leftIcon={<Plus />} size="sm">
            Small with icon
          </Button>
          <IconButton label="Delete" icon={<Trash2 />} variant="danger" />
          <Tooltip content="Tooltip content">
            <Button variant="secondary">Hover or focus me</Button>
          </Tooltip>
          <DropdownMenu trigger={<Button variant="secondary">Menu</Button>}>
            <DropdownMenuItem onSelect={() => toast.info('Edit chosen')}>Edit</DropdownMenuItem>
            <DropdownMenuItem tone="danger" onSelect={() => toast.error('Delete chosen')}>
              Delete
            </DropdownMenuItem>
          </DropdownMenu>
        </Block>

        <Block title="Form controls">
          <div className="grid grid-cols-1 w-full gap-4 md:grid-cols-3">
            <FormField label="Input" description="Helper text">
              <Input placeholder="Type here" />
            </FormField>
            <FormField label="Input with error" error="This field is required" required>
              <Input />
            </FormField>
            <FormField label="Select">
              <Select
                value={select}
                onValueChange={setSelect}
                options={[
                  { value: '', label: 'None' },
                  { value: 'a', label: 'Option A' },
                  { value: 'b', label: 'Option B', description: 'With a description' },
                ]}
              />
            </FormField>
            <FormField label="Textarea">
              <Textarea />
            </FormField>
            <FormField label="Date">
              <DateInput />
            </FormField>
            <FormField label="Switch">
              <Switch checked={switched} onCheckedChange={setSwitched} />
            </FormField>
            <Checkbox
              label="Checkbox"
              description="With a description"
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
            />
            <DateRangePicker
              label="Date range"
              value={range}
              onChange={setRange}
              today={orgTime.today()}
              className="md:col-span-2"
            />
          </div>
        </Block>

        <Block title="Status and stats">
          {[
            'ACTIVE',
            'INACTIVE',
            'TERMINATED',
            'PENDING',
            'ONLINE',
            'OFFLINE',
            'ON_BREAK',
            'APPROVED',
            'REJECTED',
          ].map((status) => (
            <EntityStatusBadge key={status} status={status} />
          ))}
          <StatusBadge tone="info">Custom info</StatusBadge>
          <div className="grid grid-cols-1 w-full gap-4 sm:grid-cols-3">
            <StatCard
              label="Present today"
              value={18}
              hint="of 21 scheduled"
              icon={<Users />}
              tone="success"
            />
            <StatCard label="Loading" value="" loading />
            <StatCard
              label="Linked card"
              value="6 / 8"
              to="/dev/components"
              tone="warning"
              icon={<Users />}
            />
          </div>
        </Block>

        <Card>
          <CardHeader title="Filter bar, table and pagination" />
          <FilterBar
            label="Filter demo rows"
            hasActiveFilters={search !== '' || select !== ''}
            onReset={() => {
              setSearch('');
              setSelect('');
            }}
          >
            <SearchInput label="Search" value={search} onChange={setSearch} placeholder="Name" />
            <FilterField label="Option">
              {({ id }) => (
                <Select
                  id={id}
                  value={select}
                  onValueChange={setSelect}
                  options={[
                    { value: '', label: 'All' },
                    { value: 'a', label: 'Option A' },
                  ]}
                />
              )}
            </FilterField>
          </FilterBar>
          <DataTable
            caption="Demo rows"
            rows={ROWS.filter((row) => row.name.toLowerCase().includes(search.toLowerCase()))}
            rowKey={(row) => row.id}
            sort={sort}
            onSortChange={setSort}
            columns={[
              { id: 'name', header: 'Name', sortField: 'name', rowHeader: true, cell: (row) => row.name },
              { id: 'status', header: 'Status', cell: (row) => <EntityStatusBadge status={row.status} /> },
            ]}
            empty={<EmptyState compact title="No rows match" />}
          />
          <Pagination meta={{ page, pageSize: 20, total: 57, totalPages: 3 }} onPageChange={setPage} />
        </Card>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <Card>
            <EmptyState
              icon={<Users />}
              title="Empty state"
              description="Explain how to add data."
              action={<Button size="sm">Add</Button>}
            />
          </Card>
          <Card>
            <ErrorState
              error={
                new ApiError({
                  code: 'INTERNAL_ERROR',
                  message: 'boom',
                  status: 500,
                  requestId: 'req_demo123',
                })
              }
              onRetry={() => toast.info('Retry')}
            />
          </Card>
          <Card className="p-5">
            <LoadingSkeleton lines={5} />
          </Card>
        </div>

        <Block title="Overlays and feedback">
          <Button variant="secondary" onClick={() => setModal(true)}>
            Open modal
          </Button>
          <Button variant="secondary" onClick={() => setDrawer(true)}>
            Open drawer
          </Button>
          <Button variant="secondary" onClick={() => setConfirm(true)}>
            Open confirm dialog
          </Button>
          <Button variant="secondary" onClick={() => toast.success('Saved')}>
            Success toast
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              toast.error('Could not save', {
                description: 'The server ran into a problem.',
                requestId: 'req_demo123',
              })
            }
          >
            Error toast
          </Button>
        </Block>

        <Card>
          <CardBody>
            <Tabs
              label="Demo tabs"
              items={[
                {
                  value: 'one',
                  label: 'First',
                  content: <p className="text-sm text-muted">First tab panel.</p>,
                },
                {
                  value: 'two',
                  label: 'Second',
                  content: <p className="text-sm text-muted">Second tab panel.</p>,
                },
              ]}
            />
          </CardBody>
        </Card>
      </div>

      <Modal
        open={modal}
        onOpenChange={setModal}
        title="Modal"
        description="Focus is trapped while it is open."
        footer={<Button onClick={() => setModal(false)}>Done</Button>}
      >
        <p className="text-sm text-muted">Modal body.</p>
      </Modal>
      <Drawer
        open={drawer}
        onOpenChange={setDrawer}
        title="Drawer"
        description="Used for create and edit forms."
        footer={<Button onClick={() => setDrawer(false)}>Done</Button>}
      >
        <p className="text-sm text-muted">Drawer body.</p>
      </Drawer>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete item"
        description="This cannot be undone."
        confirmLabel="Delete"
        tone="danger"
        onConfirm={() => setConfirm(false)}
      />
    </>
  );
}
