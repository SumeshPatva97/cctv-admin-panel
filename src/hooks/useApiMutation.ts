import { useMutation, useQueryClient, type QueryKey, type UseMutationResult } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast';
import { type ApiError, getErrorMessage, isApiError } from '@/services/api/errors';

/**
 * The slice of react-hook-form's `UseFormReturn` these helpers need. Declared structurally
 * (method syntax) so any `useForm()` result fits, whatever its generics.
 */
export interface ServerErrorTarget {
  getValues(): unknown;
  setError(name: string, error: { type?: string; message?: string }): void;
  clearErrors(name?: 'root.server'): void;
  setFocus(name: string): void;
}

export interface ApplyServerErrorsOptions {
  /** Map API `details[].path` → form field name when they differ (e.g. `{ 'roles': 'grants' }`). */
  fieldMap?: Record<string, string>;
}

/**
 * Put `VALIDATION_ERROR` / `CONFLICT` / `UNPROCESSABLE` `details[]` onto the matching form fields.
 * Anything that does not match a registered field becomes the form-level error
 * (`form.formState.errors.root?.server`). Returns true when every detail landed on a field.
 */
export function applyServerErrors(
  form: ServerErrorTarget,
  error: unknown,
  options: ApplyServerErrorsOptions = {},
): boolean {
  if (!isApiError(error)) {
    form.setError('root.server', { type: 'server', message: getErrorMessage(error) });
    return false;
  }

  const values = form.getValues() as Record<string, unknown>;
  const fieldErrors = error.is('VALIDATION_ERROR', 'CONFLICT', 'UNPROCESSABLE') ? error.fieldErrors() : {};
  const unmatched: string[] = [];
  let firstField: string | null = null;

  for (const [path, message] of Object.entries(fieldErrors)) {
    const mapped = options.fieldMap?.[path] ?? path;
    const root = mapped.split(/[.[]/)[0] ?? mapped;
    if (root in values) {
      form.setError(mapped, { type: 'server', message });
      firstField ??= mapped;
    } else {
      unmatched.push(message);
    }
  }

  const matchedAll = firstField !== null && unmatched.length === 0;
  if (!matchedAll) {
    form.setError('root.server', {
      type: 'server',
      message: unmatched.length > 0 ? unmatched.join(' ') : getErrorMessage(error),
    });
  }
  if (firstField) {
    try {
      form.setFocus(firstField);
    } catch {
      /* the field has no focusable ref (custom control) */
    }
  }
  return matchedAll;
}

export interface UseApiMutationOptions<TData, TVariables> {
  mutationFn: (variables: TVariables) => Promise<TData>;
  /** Toast shown on success. */
  successMessage?: string | ((data: TData, variables: TVariables) => string);
  /**
   * Toast title on failure (the API message becomes the description).
   * `false` suppresses the toast (the caller renders the error itself).
   */
  errorMessage?: string | false;
  /** Query keys to invalidate on success, usually `[qk.<resource>.all]`. */
  invalidate?: readonly QueryKey[];
  /** When set, validation/conflict details are mapped onto this form's fields. */
  form?: ServerErrorTarget;
  fieldMap?: Record<string, string>;
  onSuccess?: (data: TData, variables: TVariables) => void;
  onError?: (error: ApiError | Error, variables: TVariables) => void;
}

/**
 * `useMutation` with the app's conventions: success/error toasts, cache invalidation and
 * server-validation → form-field mapping.
 *
 *   const create = useApiMutation({
 *     mutationFn: (body: CreateEmployeeRequest) => api.post<Employee>('/employees', body),
 *     successMessage: 'Employee created',
 *     invalidate: [qk.employees.all],
 *     form,
 *     onSuccess: () => onClose(),
 *   });
 *   <form onSubmit={form.handleSubmit((values) => create.mutate(values))}>
 */
export function useApiMutation<TData = void, TVariables = void>(
  options: UseApiMutationOptions<TData, TVariables>,
): UseMutationResult<TData, ApiError | Error, TVariables> {
  const queryClient = useQueryClient();
  const { mutationFn, successMessage, errorMessage, invalidate, form, fieldMap, onSuccess, onError } =
    options;

  return useMutation<TData, ApiError | Error, TVariables>({
    mutationFn: (variables) => {
      form?.clearErrors('root.server');
      return mutationFn(variables);
    },
    onSuccess: async (data, variables) => {
      if (invalidate?.length) {
        await Promise.all(invalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      }
      if (successMessage) {
        toast.success(
          typeof successMessage === 'function' ? successMessage(data, variables) : successMessage,
        );
      }
      onSuccess?.(data, variables);
    },
    onError: (error, variables) => {
      const handledInForm = form ? applyServerErrors(form, error, { fieldMap }) : false;
      // Session loss is announced once by the auth layer, not per request.
      const sessionEnded = isApiError(error) && error.is('UNAUTHENTICATED', 'SESSION_REVOKED');
      // With a form, the error is rendered inline (fields or the form-level summary).
      if (errorMessage !== false && !form && !handledInForm && !sessionEnded) {
        toast.error(errorMessage ?? 'Action failed', {
          description: getErrorMessage(error),
          requestId: isApiError(error) ? error.requestId : null,
        });
      }
      onError?.(error, variables);
    },
  });
}
