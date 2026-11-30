/**
 * Hand-written API contract types (cctv-api/docs/API-CONTRACT.md, v1).
 *
 * This file is the frontend's working copy of the contract until the API publishes
 * `openapi/openapi.yaml`; at integration time run `npm run api:types` and reconcile
 * against `api.generated.ts`.
 *
 * Conventions: timestamps are ISO 8601 UTC strings, calendar dates are `YYYY-MM-DD`,
 * local times are `HH:mm`, ids are UUID strings.
 */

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

export type PageMeta = { page: number; pageSize: number; total: number; totalPages: number };

export type ApiResource<T> = { data: T };
export type ApiList<T, M extends PageMeta = PageMeta> = { data: T[]; meta: M };

export const API_ERROR_CODES = [
  'VALIDATION_ERROR',
  'IDEMPOTENCY_KEY_REQUIRED',
  'UNAUTHENTICATED',
  'INVALID_CREDENTIALS',
  'SESSION_REVOKED',
  'FORBIDDEN',
  'CSRF_FAILED',
  'MFA_ENROLLMENT_REQUIRED',
  'PASSWORD_CHANGE_REQUIRED',
  'NOT_FOUND',
  'CONFLICT',
  'INVALID_STATE_TRANSITION',
  'IDEMPOTENCY_KEY_REUSED',
  'IDEMPOTENCY_IN_PROGRESS',
  'UNPROCESSABLE',
  'ACCOUNT_LOCKED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
  'STREAMING_UNAVAILABLE',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** `details[]` entry. Validation/conflict errors carry `path` + `message`; lockout carries `retryAfterSeconds`. */
export type ApiErrorDetail = {
  path?: string;
  message?: string;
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
  /** `field:asc` | `field:desc` (per-endpoint allowlist). */
  sort?: string;
  q?: string;
};

/* ------------------------------------------------------------------ */
/* §2 Authentication                                                   */
/* ------------------------------------------------------------------ */

export type DataScope = 'ORGANIZATION' | 'TEAM' | 'SELF';

export type MeRole = { id: Id; key: string | null; name: string; siteId: Id | null; dataScope: DataScope };

export type MeEmployee = {
  id: Id;
  employeeCode: string;
  firstName: string;
  lastName: string;
  departmentId: Id | null;
  siteId: Id | null;
};

export type Me = {
  id: Id;
  email: string;
  fullName: string;
  organization: { id: Id; name: string; timezone: string };
  roles: MeRole[];
  /** Union of permission keys across all grants (UI hint only; the API enforces). */
  permissions: string[];
  employee: MeEmployee | null;
  mfaEnabled: boolean;
  mfaEnrollmentRequired: boolean;
  mustChangePassword: boolean;
};

export type CsrfResponse = { csrfToken: string };
export type LoginRequest = { email: string; password: string };
export type LoginSuccess = { user: Me };
export type LoginMfaChallenge = { mfaRequired: true; mfaToken: string };
export type LoginResponse = LoginSuccess | LoginMfaChallenge;
export type MfaVerifyRequest = { mfaToken: string; code: string };
export type ChangePasswordRequest = { currentPassword: string; newPassword: string };
export type MfaSetupResponse = { otpauthUrl: string; secret: string };
export type MfaEnableRequest = { code: string };
export type MfaDisableRequest = { password: string; code: string };

/* ------------------------------------------------------------------ */
/* §3 Permissions                                                      */
/* ------------------------------------------------------------------ */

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
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export type SystemRoleKey =
  'SUPER_ADMIN' | 'ADMIN' | 'MANAGER' | 'SECURITY_OPERATOR' | 'EMPLOYEE' | 'AUDITOR';

/* ------------------------------------------------------------------ */
/* §4 Organization, sites, users, roles                                */
/* ------------------------------------------------------------------ */

export type OrganizationSettings = {
  enforceMfaForPrivilegedRoles: boolean;
  defaultLateGraceMinutes: number;
  auditRetentionDays: number;
  cameraNoticeText: string;
};

export type Organization = {
  id: Id;
  name: string;
  timezone: string;
  status: 'ACTIVE' | 'SUSPENDED';
  settings: OrganizationSettings;
};

export type UpdateOrganizationRequest = {
  name?: string;
  timezone?: string;
  settings?: Partial<OrganizationSettings>;
};

export type SiteStatus = 'ACTIVE' | 'ARCHIVED';

export type Site = {
  id: Id;
  name: string;
  address: string | null;
  timezone: string | null;
  status: SiteStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type CreateSiteRequest = { name: string; address?: string | null; timezone?: string | null };
export type UpdateSiteRequest = Partial<CreateSiteRequest> & { status?: SiteStatus };
export type SiteListQuery = ListQuery & { status?: SiteStatus };

export type RoleGrant = { roleId: Id; siteId: Id | null };

export type UserStatus = 'ACTIVE' | 'DISABLED';

export type UserRole = { id: Id; key: string | null; name: string; siteId: Id | null };

export type User = {
  id: Id;
  email: string;
  fullName: string;
  status: UserStatus;
  mfaEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: IsoDateTime | null;
  roles: UserRole[];
  employee: { id: Id; employeeCode: string; firstName: string; lastName: string } | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type CreateUserRequest = {
  email: string;
  fullName: string;
  password: string;
  roles: RoleGrant[];
  employeeId?: Id;
};

export type UpdateUserRequest = {
  fullName?: string;
  status?: UserStatus;
  roles?: RoleGrant[];
  employeeId?: Id | null;
};

export type ResetPasswordRequest = { newPassword: string };
export type UserListQuery = ListQuery & { status?: UserStatus; roleId?: Id };

export type Role = {
  id: Id;
  key: string | null;
  name: string;
  description: string | null;
  dataScope: DataScope;
  isSystem: boolean;
  isPrivileged: boolean;
  permissions: string[];
  userCount: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type CreateRoleRequest = {
  name: string;
  description?: string | null;
  dataScope: DataScope;
  isPrivileged?: boolean;
  permissions: string[];
};

export type UpdateRoleRequest = Partial<CreateRoleRequest>;

export type Permission = { key: string; description: string };

/* ------------------------------------------------------------------ */
/* §5 Departments, employees, shifts                                   */
/* ------------------------------------------------------------------ */

export type PersonRef = { id: Id; firstName: string; lastName: string };

export type DepartmentStatus = 'ACTIVE' | 'ARCHIVED';

export type Department = {
  id: Id;
  name: string;
  description: string | null;
  siteId: Id | null;
  managerEmployeeId: Id | null;
  manager: PersonRef | null;
  employeeCount: number;
  status: DepartmentStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type CreateDepartmentRequest = {
  name: string;
  description?: string | null;
  siteId?: Id | null;
  managerEmployeeId?: Id | null;
};

export type UpdateDepartmentRequest = Partial<CreateDepartmentRequest>;
export type DepartmentListQuery = ListQuery & { status?: DepartmentStatus; siteId?: Id };

export type EmployeeStatus = 'ACTIVE' | 'INACTIVE' | 'TERMINATED';

export type ShiftRef = { id: Id; name: string; startLocalTime: LocalTime; endLocalTime: LocalTime };

export type EmployeeCurrentShift = {
  assignmentId: Id;
  shiftId: Id;
  name: string;
  startLocalTime: LocalTime;
  endLocalTime: LocalTime;
};

export type Employee = {
  id: Id;
  employeeCode: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  jobTitle: string | null;
  status: EmployeeStatus;
  hireDate: IsoDate | null;
  terminationDate: IsoDate | null;
  departmentId: Id | null;
  department: { id: Id; name: string } | null;
  managerId: Id | null;
  manager: PersonRef | null;
  siteId: Id | null;
  site: { id: Id; name: string } | null;
  userId: Id | null;
  user: { id: Id; email: string; status: UserStatus } | null;
  /** Assignment effective today. */
  currentShift: EmployeeCurrentShift | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type CreateEmployeeRequest = {
  employeeCode: string;
  firstName: string;
  lastName: string;
  email?: string | null;
  phone?: string | null;
  jobTitle?: string | null;
  departmentId?: Id | null;
  managerId?: Id | null;
  siteId?: Id | null;
  hireDate?: IsoDate | null;
  status?: EmployeeStatus;
};

export type UpdateEmployeeRequest = Partial<CreateEmployeeRequest> & {
  terminationDate?: IsoDate | null;
  /** Link/unlink a login. */
  userId?: Id | null;
};

export type EmployeeListQuery = ListQuery & {
  status?: EmployeeStatus;
  departmentId?: Id;
  siteId?: Id;
  managerId?: Id;
};

export type BreakType = 'MEAL' | 'REST' | 'OTHER';

export type BreakPolicy = { paidBreakTypes: BreakType[]; paidBreakMinutesCap: number | null };

export type ShiftStatus = 'ACTIVE' | 'ARCHIVED';

export type Shift = {
  id: Id;
  name: string;
  startLocalTime: LocalTime;
  endLocalTime: LocalTime;
  isOvernight: boolean;
  /** ISO weekday numbers, 1 = Monday … 7 = Sunday. */
  workDays: number[];
  lateGraceMinutes: number;
  breakPolicy: BreakPolicy;
  scheduledMinutes: number;
  assignedEmployeeCount: number;
  status: ShiftStatus;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type CreateShiftRequest = {
  name: string;
  startLocalTime: LocalTime;
  endLocalTime: LocalTime;
  workDays: number[];
  lateGraceMinutes?: number;
  breakPolicy?: BreakPolicy;
};

export type UpdateShiftRequest = Partial<CreateShiftRequest>;
export type ShiftListQuery = ListQuery & { status?: ShiftStatus };

export type ShiftAssignment = {
  id: Id;
  employeeId: Id;
  shiftId: Id;
  shift: ShiftRef;
  effectiveFrom: IsoDate;
  effectiveTo: IsoDate | null;
  createdAt: IsoDateTime;
};

export type CreateShiftAssignmentRequest = {
  shiftId: Id;
  effectiveFrom: IsoDate;
  effectiveTo?: IsoDate | null;
};

/* ------------------------------------------------------------------ */
/* §6 Attendance                                                       */
/* ------------------------------------------------------------------ */

export type AttendanceState = 'NOT_STARTED' | 'WORKING' | 'ON_BREAK' | 'COMPLETED';

export type Break = {
  id: Id;
  workSessionId: Id;
  breakType: BreakType;
  startedAt: IsoDateTime;
  endedAt: IsoDateTime | null;
  durationSeconds: number | null;
};

export type AttendanceSource = 'EMPLOYEE_MANUAL' | 'ADMIN_MANUAL' | 'SYSTEM';

export type WorkSession = {
  id: Id;
  startedAt: IsoDateTime;
  endedAt: IsoDateTime | null;
  source: AttendanceSource;
  siteId: Id | null;
  voidedAt: IsoDateTime | null;
  durationSeconds: number | null;
  breaks: Break[];
};

export type AttendanceEventType = 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END' | 'ADMIN_ADJUSTMENT';

export type AttendanceEvent = {
  id: Id;
  eventType: AttendanceEventType;
  occurredAt: IsoDateTime;
  receivedAt: IsoDateTime;
  clientReportedAt: IsoDateTime | null;
  source: AttendanceSource;
  actor: { id: Id; fullName: string } | null;
  note: string | null;
  metadata: unknown;
};

export type AttendanceDayStatus = 'IN_PROGRESS' | 'COMPLETED';

export type AttendanceDay = {
  id: Id;
  employeeId: Id;
  employee: {
    id: Id;
    employeeCode: string;
    firstName: string;
    lastName: string;
    departmentId: Id | null;
    departmentName: string | null;
  };
  localWorkDate: IsoDate;
  timezone: string;
  shift: ShiftRef | null;
  status: AttendanceDayStatus;
  firstCheckInAt: IsoDateTime | null;
  lastCheckOutAt: IsoDateTime | null;
  isLate: boolean;
  lateMinutes: number;
  grossWorkSeconds: number;
  breakSeconds: number;
  deductedBreakSeconds: number;
  netWorkSeconds: number;
  flaggedForReview: boolean;
  flagReason: string | null;
  hasAdjustments: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type AttendanceDayDetail = AttendanceDay & {
  sessions: WorkSession[];
  events: AttendanceEvent[];
  corrections: CorrectionRequest[];
};

export type AttendanceAction = 'CHECK_IN' | 'CHECK_OUT' | 'BREAK_START' | 'BREAK_END';

export type AttendanceToday = {
  state: AttendanceState;
  serverTime: IsoDateTime;
  timezone: string;
  localDate: IsoDate;
  shift: (ShiftRef & { lateGraceMinutes: number }) | null;
  /** Totals include the running session up to `serverTime`. */
  day: AttendanceDay | null;
  openSession: WorkSession | null;
  openBreak: Break | null;
  liveGrossWorkSeconds: number;
  liveBreakSeconds: number;
  liveNetWorkSeconds: number;
  allowedActions: AttendanceAction[];
};

export type AttendanceSelfQuery = ListQuery & { from?: IsoDate; to?: IsoDate };

export type AttendanceSummary = {
  from: IsoDate;
  to: IsoDate;
  daysWorked: number;
  lateDays: number;
  grossWorkSeconds: number;
  breakSeconds: number;
  netWorkSeconds: number;
  scheduledSeconds: number;
  days: { localWorkDate: IsoDate; netWorkSeconds: number; isLate: boolean; status: AttendanceDayStatus }[];
};

/** All four action endpoints require an `Idempotency-Key` header. */
export type CheckInRequest = { clientTime?: IsoDateTime; siteId?: Id; note?: string };
export type CheckOutRequest = { clientTime?: IsoDateTime; note?: string };
export type BreakStartRequest = { breakType?: BreakType; clientTime?: IsoDateTime };
export type BreakEndRequest = { clientTime?: IsoDateTime };

export type AttendanceListQuery = ListQuery & {
  from?: IsoDate;
  to?: IsoDate;
  employeeId?: Id;
  departmentId?: Id;
  siteId?: Id;
  status?: AttendanceDayStatus;
  isLate?: boolean;
  flagged?: boolean;
};

export type CorrectionChange =
  | { type: 'ADD_SESSION'; startedAt: IsoDateTime; endedAt: IsoDateTime }
  | { type: 'EDIT_SESSION'; workSessionId: Id; startedAt?: IsoDateTime; endedAt?: IsoDateTime }
  | { type: 'VOID_SESSION'; workSessionId: Id }
  | { type: 'EDIT_BREAK'; breakId: Id; startedAt?: IsoDateTime; endedAt?: IsoDateTime };

export type CorrectionStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export type CorrectionRequest = {
  id: Id;
  employeeId: Id;
  employee: { id: Id; employeeCode: string; firstName: string; lastName: string };
  attendanceDayId: Id | null;
  localWorkDate: IsoDate;
  type: CorrectionChange['type'];
  requestedChange: CorrectionChange;
  reason: string;
  status: CorrectionStatus;
  requestedBy: { id: Id; fullName: string };
  reviewedBy: { id: Id; fullName: string } | null;
  reviewedAt: IsoDateTime | null;
  reviewNote: string | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type AdjustmentRequest = { employeeId: Id; change: CorrectionChange; reason: string };
export type CreateCorrectionRequest = { localWorkDate: IsoDate; change: CorrectionChange; reason: string };
export type ApproveCorrectionRequest = { note?: string };
export type RejectCorrectionRequest = { note: string };

export type CorrectionListQuery = ListQuery & {
  /** `mine` (default, `attendance:self`) or `review` (`corrections:review`). */
  scope?: 'mine' | 'review';
  status?: CorrectionStatus;
  employeeId?: Id;
  from?: IsoDate;
  to?: IsoDate;
};

/* ------------------------------------------------------------------ */
/* §7 Dashboard, reports, audit                                        */
/* ------------------------------------------------------------------ */

export type DashboardAttendance = {
  scheduled: number;
  present: number;
  absent: number;
  late: number;
  onBreak: number;
  working: number;
  completed: number;
  activeEmployees: number;
};

export type DashboardCameras = {
  total: number;
  online: number;
  offline: number;
  error: number;
  disabled: number;
  pending: number;
};

export type DashboardTrendPoint = { date: IsoDate; present: number; late: number; absent: number };

export type DashboardExceptionType = 'LATE' | 'ABSENT' | 'FLAGGED' | 'MISSING_CHECK_OUT';

export type DashboardException = {
  attendanceDayId: Id | null;
  employeeId: Id;
  employeeName: string;
  type: DashboardExceptionType;
  detail: string;
};

export type DashboardActivity = {
  id: Id;
  action: string;
  entityType: string;
  entityId: Id | null;
  actorName: string | null;
  createdAt: IsoDateTime;
};

export type DashboardSummary = {
  date: IsoDate;
  timezone: string;
  generatedAt: IsoDateTime;
  /** `null` without `attendance:read`. */
  attendance: DashboardAttendance | null;
  /** `null` without `cameras:read`. */
  cameras: DashboardCameras | null;
  /** Last 14 days. */
  trend: DashboardTrendPoint[] | null;
  /** Max 20. */
  exceptions: DashboardException[] | null;
  /** `null` without `corrections:review`. */
  pendingCorrections: number | null;
  /** `null` without `audit:read`; max 10. */
  recentActivity: DashboardActivity[] | null;
};

export type ReportAttendanceStatus = 'PRESENT' | 'LATE' | 'ABSENT' | 'IN_PROGRESS';

export type ReportFilters = {
  /** Required; range max 92 days. */
  from: IsoDate;
  to: IsoDate;
  employeeId?: Id;
  departmentId?: Id;
  siteId?: Id;
  status?: 'PRESENT' | 'LATE' | 'ABSENT';
};

export type ReportQuery = ListQuery & ReportFilters;

export type AttendanceReportRow = {
  localWorkDate: IsoDate;
  employeeId: Id;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  shiftName: string | null;
  status: ReportAttendanceStatus;
  firstCheckInAt: IsoDateTime | null;
  lastCheckOutAt: IsoDateTime | null;
  lateMinutes: number;
  grossWorkSeconds: number;
  breakSeconds: number;
  netWorkSeconds: number;
  hasAdjustments: boolean;
};

export type AttendanceReportSummary = {
  present: number;
  late: number;
  absent: number;
  totalNetWorkSeconds: number;
};
export type AttendanceReportMeta = PageMeta & { summary: AttendanceReportSummary };

export type WorkingHoursReportRow = {
  employeeId: Id;
  employeeCode: string;
  employeeName: string;
  departmentName: string | null;
  daysScheduled: number;
  daysWorked: number;
  daysAbsent: number;
  lateDays: number;
  grossWorkSeconds: number;
  breakSeconds: number;
  netWorkSeconds: number;
  scheduledSeconds: number;
  overtimeSeconds: number;
  averageNetSecondsPerDay: number;
};

export type CameraHealthReportQuery = ListQuery & { from: IsoDate; to: IsoDate; siteId?: Id };

export type CameraHealthReportRow = {
  cameraId: Id;
  cameraName: string;
  siteName: string;
  status: CameraStatus;
  checks: number;
  onlineChecks: number;
  offlineChecks: number;
  errorChecks: number;
  uptimePercent: number;
  lastHealthCheckAt: IsoDateTime | null;
  lastOnlineAt: IsoDateTime | null;
};

export type ReportName = 'attendance' | 'working-hours' | 'camera-health';

/** `POST /reports/exports` → `200 text/csv` attachment. */
export type ReportExportRequest = {
  report: ReportName;
  filters: Partial<ReportFilters> & { from: IsoDate; to: IsoDate };
};

export type AuditLog = {
  id: Id;
  action: string;
  entityType: string;
  entityId: Id | null;
  actor: { id: Id; fullName: string; email: string } | null;
  metadata: unknown;
  requestId: string | null;
  ipAddress: string | null;
  createdAt: IsoDateTime;
};

export type AuditLogQuery = ListQuery & {
  from?: string;
  to?: string;
  actorUserId?: Id;
  action?: string;
  entityType?: string;
  entityId?: Id;
};

/* ------------------------------------------------------------------ */
/* §8 Cameras and streaming                                            */
/* ------------------------------------------------------------------ */

export type CameraStatus = 'PENDING' | 'CONFIGURING' | 'ONLINE' | 'OFFLINE' | 'ERROR' | 'DISABLED';
export type CameraHealthStatus = 'ONLINE' | 'OFFLINE' | 'ERROR';
export type CameraType = 'IP_CAMERA' | 'NVR_CHANNEL';
export type CameraTransport = 'TCP' | 'UDP';

export type Camera = {
  id: Id;
  name: string;
  description: string | null;
  location: string | null;
  siteId: Id;
  site: { id: Id; name: string };
  type: CameraType;
  provider: 'GENERIC_RTSP';
  status: CameraStatus;
  lastHealthStatus: CameraHealthStatus | null;
  lastHealthCheckAt: IsoDateTime | null;
  lastOnlineAt: IsoDateTime | null;
  canViewLive: boolean;
  canManage: boolean;
  /** Only with `cameras:manage`; never contains username/password/path/URL. */
  connection?: { host: string; port: number; transport: CameraTransport; hasCredentials: boolean };
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
};

export type CreateCameraRequest = {
  name: string;
  siteId: Id;
  description?: string | null;
  location?: string | null;
  type?: CameraType;
  host: string;
  port?: number;
  transport?: CameraTransport;
  /** e.g. `/Streaming/Channels/101`. */
  rtspPath: string;
  username?: string;
  password?: string;
};

/** Omitted `password` keeps the stored secret. `status` toggles disable/enable. */
export type UpdateCameraRequest = Partial<CreateCameraRequest> & { status?: 'DISABLED' | 'PENDING' };

export type CameraListQuery = ListQuery & { status?: CameraStatus; siteId?: Id };

export type CameraHealthCheck = {
  id: Id;
  status: CameraHealthStatus;
  source: 'SCHEDULED' | 'MANUAL_TEST' | 'GATEWAY';
  checkedAt: IsoDateTime;
  details: { code: string; message: string; latencyMs?: number } | null;
};

export type CameraHealth = {
  cameraId: Id;
  status: CameraStatus;
  lastHealthStatus: CameraHealthStatus | null;
  lastHealthCheckAt: IsoDateTime | null;
  lastOnlineAt: IsoDateTime | null;
  /** Last 20 checks. */
  recent: CameraHealthCheck[];
};

export type ConnectionTestCode =
  | 'OK'
  | 'UNREACHABLE'
  | 'TIMEOUT'
  | 'AUTH_FAILED'
  | 'STREAM_NOT_FOUND'
  | 'UNSUPPORTED_CODEC'
  | 'TARGET_NOT_ALLOWED'
  | 'GATEWAY_UNAVAILABLE'
  | 'UNKNOWN';

export type ConnectionTestResult = {
  ok: boolean;
  status: CameraHealthStatus;
  code: ConnectionTestCode;
  message: string;
  latencyMs: number | null;
  checkedAt: IsoDateTime;
};

export type CameraAssignment = { userId: Id; fullName: string; email: string };
export type UpdateCameraAssignmentsRequest = { userIds: Id[] };

export type IceServer = { urls: string[]; username?: string; credential?: string };

export type StreamSession = {
  sessionId: Id;
  cameraId: Id;
  protocol: 'WHEP';
  whepUrl: string;
  token: string;
  expiresAt: IsoDateTime;
  iceServers: IceServer[];
};

/* ------------------------------------------------------------------ */
/* §9 Realtime (Socket.IO) — invalidation hints                        */
/* ------------------------------------------------------------------ */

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

export type HealthLive = { status: 'ok' };
export type HealthReady = {
  status: 'ok';
  checks: { database: 'ok'; redis: 'ok' | 'disabled'; streaming: 'ok' | 'degraded' | 'disabled' };
};
