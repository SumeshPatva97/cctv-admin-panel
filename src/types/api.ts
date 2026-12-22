/**
 * API contract types — thin aliases of `api.generated.ts`.
 *
 * `api.generated.ts` is generated from the API's OpenAPI document
 * (`cctv-api/openapi/openapi.yaml`, itself generated from the API's Zod schemas) by
 * `npm run api:types`. Application code imports the names below, never the generated file, so a
 * change of the contract becomes a TypeScript error exactly where the app relies on the old
 * shape. `npm run api:types:check` (and a unit test) fail while the generated file is stale.
 *
 * Only what the document does not describe is written by hand here: the realtime events (§9),
 * the ordered permission catalog, and two details marked "OpenAPI gap" below. Add a type here by aliasing a generated schema.
 *
 * Conventions: timestamps are ISO 8601 UTC strings, calendar dates are `YYYY-MM-DD`,
 * local times are `HH:mm`, ids are UUID strings.
 */
import type { components, paths } from './api.generated';

type Schemas = components['schemas'];

/** Query parameters a `GET` endpoint accepts, e.g. `QueryOf<'/api/v1/employees'>`. */
type QueryOf<P extends keyof paths> = paths[P] extends { get: { parameters: { query?: infer Q } } }
  ? NonNullable<Q>
  : never;

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

/** UUID string. */
export type Id = string;
/** ISO 8601 UTC timestamp, e.g. `2026-11-30T08:30:00.000Z`. */
export type IsoDateTime = string;
/** Calendar date `YYYY-MM-DD`. */
export type IsoDate = string;
/** Local wall-clock time `HH:mm`. */
export type LocalTime = string;

/* ------------------------------------------------------------------ */
/* §1 Envelopes and errors                                             */
/* ------------------------------------------------------------------ */

export type PageMeta = Schemas['PaginationMeta'];

export type ApiResource<T> = { data: T };
export type ApiList<T, M extends PageMeta = PageMeta> = { data: T[]; meta: M };

export type ApiErrorCode = Schemas['ErrorResponse']['error']['code'];

/** `details[]` entry. Validation/conflict errors carry `path` + `message`; lockout carries `retryAfterSeconds`. */
export type ApiErrorDetail = Schemas['ErrorResponse']['error']['details'][number] & {
  /** `423 ACCOUNT_LOCKED` only (OpenAPI gap: not described in the document). */
  retryAfterSeconds?: number;
  [key: string]: unknown;
};

export type ApiErrorBody = {
  error: {
    code: ApiErrorCode | (string & {});
    message: string;
    requestId?: string;
    details?: ApiErrorDetail[];
  };
};

/** Query parameters shared by every list endpoint. */
export type ListQuery = {
  page?: number;
  pageSize?: number;
  /** `field:asc` | `field:desc` (per-endpoint allowlist; not every list can be sorted). */
  sort?: string;
  q?: string;
};

/* ------------------------------------------------------------------ */
/* §2 Authentication                                                   */
/* ------------------------------------------------------------------ */

export type Me = Schemas['Me'];
export type MeRole = Me['roles'][number];
export type MeEmployee = NonNullable<Me['employee']>;
export type DataScope = MeRole['dataScope'];

export type CsrfResponse = Schemas['CsrfToken'];
export type LoginRequest = Schemas['LoginRequest'];
export type LoginSuccess = Schemas['SessionResponse'];
export type LoginMfaChallenge = Schemas['MfaChallenge'];
export type LoginResponse = Schemas['LoginResponse'];
export type MfaVerifyRequest = Schemas['MfaVerifyRequest'];
export type ChangePasswordRequest = Schemas['ChangePasswordRequest'];
export type MfaSetupResponse = Schemas['MfaSetupResponse'];
export type MfaEnableRequest = Schemas['MfaEnableRequest'];
export type MfaDisableRequest = Schemas['MfaDisableRequest'];

/* ------------------------------------------------------------------ */
/* §3 Permissions                                                      */
/* ------------------------------------------------------------------ */

export type PermissionKey = Schemas['CreateRoleRequest']['permissions'][number];

/**
 * The permission catalog in display order. `satisfies` rejects a key the API does not know;
 * the check below it rejects a key of the API that is missing here.
 */
export const PERMISSION_KEYS = [
  'dashboard:view',
  'employees:read',
  'employees:manage',
  'departments:read',
  'departments:manage',
  'shifts:read',
  'shifts:manage',
  'attendance:self',
  'attendance:read',
  'attendance:manage',
  'corrections:review',
  'reports:view',
  'reports:export',
  'cameras:read',
  'cameras:view_live',
  'cameras:manage',
  'sites:read',
  'sites:manage',
  'users:read',
  'users:manage',
  'roles:read',
  'roles:manage',
  'audit:read',
  'settings:read',
  'settings:manage',
] as const satisfies readonly PermissionKey[];

type MissingPermissionKeys = Exclude<PermissionKey, (typeof PERMISSION_KEYS)[number]>;
/** Fails to compile when the API's catalog has a key that `PERMISSION_KEYS` lacks. */
export const PERMISSION_KEYS_ARE_COMPLETE: [MissingPermissionKeys] extends [never] ? true : never = true;

export type SystemRoleKey =
  'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'SECURITY_OPERATOR' | 'EMPLOYEE' | 'AUDITOR';

/* ------------------------------------------------------------------ */
/* §4 Organization, sites, users, roles                                */
/* ------------------------------------------------------------------ */

export type Organization = Schemas['Organization'];
export type OrganizationSettings = Organization['settings'];
export type UpdateOrganizationRequest = Schemas['UpdateOrganizationRequest'];

export type Site = Schemas['Site'];
export type SiteStatus = Site['status'];
export type CreateSiteRequest = Schemas['CreateSiteRequest'];
export type UpdateSiteRequest = Schemas['UpdateSiteRequest'];
export type SiteListQuery = QueryOf<'/api/v1/sites'>;

export type RoleGrant = Schemas['RoleGrant'];

export type User = Schemas['User'];
export type UserStatus = User['status'];
export type UserRole = User['roles'][number];
export type CreateUserRequest = Schemas['CreateUserRequest'];
export type UpdateUserRequest = Schemas['UpdateUserRequest'];
export type ResetPasswordRequest = Schemas['ResetPasswordRequest'];
export type UserListQuery = QueryOf<'/api/v1/users'>;

export type Role = Schemas['Role'];
export type CreateRoleRequest = Schemas['CreateRoleRequest'];
export type UpdateRoleRequest = Schemas['UpdateRoleRequest'];

export type Permission = Schemas['Permission'];

/* ------------------------------------------------------------------ */
/* §5 Departments, employees, shifts                                   */
/* ------------------------------------------------------------------ */

export type Department = Schemas['Department'];
export type DepartmentStatus = Department['status'];
export type PersonRef = NonNullable<Department['manager']>;
export type CreateDepartmentRequest = Schemas['CreateDepartmentRequest'];
export type UpdateDepartmentRequest = Schemas['UpdateDepartmentRequest'];
export type DepartmentListQuery = QueryOf<'/api/v1/departments'>;

export type Employee = Schemas['Employee'];
export type EmployeeStatus = Employee['status'];
export type EmployeeCurrentShift = NonNullable<Employee['currentShift']>;
export type CreateEmployeeRequest = Schemas['CreateEmployeeRequest'];
export type UpdateEmployeeRequest = Schemas['UpdateEmployeeRequest'];
export type EmployeeListQuery = QueryOf<'/api/v1/employees'>;

export type BreakPolicy = Schemas['BreakPolicy'];
export type BreakType = BreakPolicy['paidBreakTypes'][number];

export type Shift = Schemas['Shift'];
export type ShiftStatus = Shift['status'];
export type CreateShiftRequest = Schemas['CreateShiftRequest'];
export type UpdateShiftRequest = Schemas['UpdateShiftRequest'];
export type ShiftListQuery = QueryOf<'/api/v1/shifts'>;

export type ShiftAssignment = Schemas['ShiftAssignment'];
export type ShiftRef = ShiftAssignment['shift'];
export type CreateShiftAssignmentRequest = Schemas['CreateShiftAssignmentRequest'];

/* ------------------------------------------------------------------ */
/* §6 Attendance                                                       */
/* ------------------------------------------------------------------ */

export type Break = Schemas['Break'];
export type WorkSession = Schemas['WorkSession'];
export type AttendanceSource = WorkSession['source'];

export type AttendanceEvent = Schemas['AttendanceEvent'];
export type AttendanceEventType = AttendanceEvent['eventType'];

export type AttendanceDay = Schemas['AttendanceDay'];
export type AttendanceDayStatus = AttendanceDay['status'];

export type CorrectionChange = Schemas['CorrectionChange'];
export type CorrectionRequest = Schemas['CorrectionRequest'];
export type CorrectionStatus = CorrectionRequest['status'];

export type AttendanceDayDetail = Schemas['AttendanceDayDetail'];

/** The totals of `day` include the running session up to `serverTime`. */
export type AttendanceToday = Schemas['AttendanceToday'];
export type AttendanceState = AttendanceToday['state'];
export type AttendanceAction = AttendanceToday['allowedActions'][number];

export type AttendanceSelfQuery = QueryOf<'/api/v1/attendance/me'>;
export type AttendanceSummary = Schemas['AttendanceSummary'];

/** All four action endpoints require an `Idempotency-Key` header. */
export type CheckInRequest = Schemas['CheckInRequest'];
export type CheckOutRequest = Schemas['CheckOutRequest'];
/**
 * OpenAPI gap: `breakType` is optional for the API (default `REST`) but the document, which
 * describes the parsed body, lists it as required.
 */
export type BreakStartRequest = Omit<Schemas['BreakStartRequest'], 'breakType'> & {
  breakType?: Schemas['BreakStartRequest']['breakType'];
};
export type BreakEndRequest = Schemas['BreakEndRequest'];

export type AttendanceListQuery = QueryOf<'/api/v1/attendance'>;

export type AdjustmentRequest = Schemas['AttendanceAdjustmentRequest'];
export type CreateCorrectionRequest = Schemas['CreateCorrectionRequest'];
export type ApproveCorrectionRequest = Schemas['ApproveCorrectionRequest'];
export type RejectCorrectionRequest = Schemas['RejectCorrectionRequest'];

/** `scope`: `mine` (default, `attendance:self`) or `review` (`corrections:review`). */
export type CorrectionListQuery = QueryOf<'/api/v1/attendance/corrections'>;

/* ------------------------------------------------------------------ */
/* §7 Dashboard, reports, audit                                        */
/* ------------------------------------------------------------------ */

export type DashboardSummary = Schemas['DashboardSummary'];
/** `null` in the summary without `attendance:read`. */
export type DashboardAttendance = NonNullable<DashboardSummary['attendance']>;
/** `null` in the summary without `cameras:read`. */
export type DashboardCameras = NonNullable<DashboardSummary['cameras']>;
/** Last 14 days. */
export type DashboardTrendPoint = NonNullable<DashboardSummary['trend']>[number];
/** Max 20. */
export type DashboardException = NonNullable<DashboardSummary['exceptions']>[number];
export type DashboardExceptionType = DashboardException['type'];
/** `null` in the summary without `audit:read`; max 10. */
export type DashboardActivity = NonNullable<DashboardSummary['recentActivity']>[number];

/** `from` and `to` are required; the range is at most 92 days. Reports cannot be sorted. */
export type ReportQuery = QueryOf<'/api/v1/reports/attendance'>;
export type ReportFilters = Omit<ReportQuery, 'page' | 'pageSize'>;

export type AttendanceReportRow = Schemas['AttendanceReportRow'];
export type ReportAttendanceStatus = AttendanceReportRow['status'];
export type AttendanceReportMeta = Schemas['AttendanceReportMeta'];
export type AttendanceReportSummary = AttendanceReportMeta['summary'];

export type WorkingHoursReportRow = Schemas['WorkingHoursReportRow'];

export type CameraHealthReportQuery = QueryOf<'/api/v1/reports/camera-health'>;
export type CameraHealthReportRow = Schemas['CameraHealthReportRow'];

/** `POST /reports/exports` → `200 text/csv` attachment. */
export type ReportExportRequest = Schemas['ReportExportRequest'];
export type ReportName = ReportExportRequest['report'];

export type AuditLog = Schemas['AuditLog'];
export type AuditLogQuery = QueryOf<'/api/v1/audit-logs'>;

/* ------------------------------------------------------------------ */
/* §8 Cameras and streaming                                            */
/* ------------------------------------------------------------------ */

export type Camera = Schemas['Camera'];
export type CameraStatus = Camera['status'];
export type CameraHealthStatus = NonNullable<Camera['lastHealthStatus']>;
export type CameraType = Camera['type'];
export type CameraTransport = NonNullable<Camera['connection']>['transport'];

export type CreateCameraRequest = Schemas['CreateCameraRequest'];
/** Omitted `password` keeps the stored secret. `status` toggles disable/enable. */
export type UpdateCameraRequest = Schemas['UpdateCameraRequest'];
export type CameraListQuery = QueryOf<'/api/v1/cameras'>;

export type CameraHealth = Schemas['CameraHealth'];
/** `CameraHealth.recent` holds the last 20 checks. */
export type CameraHealthCheck = CameraHealth['recent'][number];

export type ConnectionTestResult = Schemas['ConnectionTestResult'];
export type ConnectionTestCode = ConnectionTestResult['code'];

export type CameraAssignment = Schemas['CameraAssignment'];
export type UpdateCameraAssignmentsRequest = Schemas['ReplaceCameraAssignmentsRequest'];

export type StreamSession = Schemas['StreamSession'];
export type IceServer = StreamSession['iceServers'][number];

/* ------------------------------------------------------------------ */
/* §9 Realtime (Socket.IO) — invalidation hints                        */
/* ------------------------------------------------------------------ */

/** Not part of the OpenAPI document (API-CONTRACT.md §9); payload members reuse its types. */
export type RealtimeEvents = {
  'attendance.updated': {
    attendanceDayId: Id;
    employeeId: Id;
    localWorkDate: IsoDate;
    state: AttendanceState;
  };
  'correction.updated': { correctionRequestId: Id; employeeId: Id; status: CorrectionStatus };
  'camera.status_changed': { cameraId: Id; status: CameraStatus };
  'camera.health_changed': {
    cameraId: Id;
    lastHealthStatus: CameraHealthStatus | null;
    checkedAt: IsoDateTime;
  };
  'stream.session_revoked': { sessionId: Id; cameraId: Id; reason: string };
};

export type RealtimeEventName = keyof RealtimeEvents;

/* ------------------------------------------------------------------ */
/* §10 Health                                                          */
/* ------------------------------------------------------------------ */

export type HealthLive = Schemas['HealthLive'];
export type HealthReady = Schemas['HealthReady'];
