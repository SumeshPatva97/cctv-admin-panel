/**
 * Design-system barrel. Feature code imports UI from here:
 *
 *   import { Button, DataTable, FormField, Input, PageHeader, toast } from '@/components/ui';
 */
export { Button, ButtonLink, buttonStyles } from './Button';
export type { ButtonProps, ButtonLinkProps, ButtonSize, ButtonVariant } from './Button';
export { IconButton } from './IconButton';
export type { IconButtonProps } from './IconButton';
export { Input, Textarea, DateInput } from './Input';
export type { InputProps, TextareaProps, DateInputProps } from './Input';
export { Select } from './Select';
export type { SelectOption, SelectProps } from './Select';
export { Checkbox, Switch } from './Checkbox';
export type { CheckboxProps, SwitchProps } from './Checkbox';
export { DateRangePicker, DEFAULT_DATE_PRESETS } from './DateRangePicker';
export type { DateRange, DateRangePickerProps, DateRangePreset } from './DateRangePicker';
export { Modal, Drawer } from './Modal';
export type { ModalProps, DrawerProps } from './Modal';
export { ConfirmDialog } from './ConfirmDialog';
export type { ConfirmDialogProps } from './ConfirmDialog';
export { DropdownMenu, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from './DropdownMenu';
export { Tabs, NavTabs } from './Tabs';
export type { TabItem, NavTabItem } from './Tabs';
export { Tooltip, TooltipProvider } from './Tooltip';
export { Card, CardHeader, CardBody, DescriptionList, DescriptionItem } from './Card';
export { EmptyState, ErrorState, LoadingSkeleton, Skeleton, Spinner, PageLoader } from './feedback';
export type { EmptyStateProps, ErrorStateProps } from './feedback';
export { Toaster } from './Toaster';
export { toast } from './toast';
export type { ToastOptions } from './toast';

export { FormField, FormError, useFieldControlProps } from '@/components/forms/FormField';
export type { FormFieldProps } from '@/components/forms/FormField';

export { DataTable, parseSort } from '@/components/data-display/DataTable';
export type { Column, DataTableProps } from '@/components/data-display/DataTable';
export { Pagination } from '@/components/data-display/Pagination';
export { FilterBar, FilterField, SearchInput } from '@/components/data-display/FilterBar';
export { StatusBadge, EntityStatusBadge, statusMeta } from '@/components/data-display/StatusBadge';
export type { StatusTone } from '@/components/data-display/StatusBadge';
export { StatCard } from '@/components/data-display/StatCard';

export { PageHeader } from '@/components/layout/PageHeader';
export type { PageHeaderProps } from '@/components/layout/PageHeader';
