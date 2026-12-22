import { addCalendarDays, todayInTimeZone } from '@/lib/datetime';
import type { Department, Employee, Shift, ShiftAssignment } from '@/types/api';
import { DEPARTMENT_IDS, SHIFT_IDS, SITE_IDS, USER_IDS, employeeId } from '../ids';
import { defineCollection, seedId } from '../store';
import { getOrganization, sites, users } from './identity';

/* Synthetic workforce data: departments, employees, shifts, shift assignments. */

const T0 = '2026-01-05T04:30:00.000Z';

export type DepartmentRow = Omit<Department, 'manager' | 'employeeCount'>;

export const departments = defineCollection<DepartmentRow>('departments', () => {
  const department = (
    id: string,
    name: string,
    description: string | null,
    siteId: string | null,
    managerEmployeeId: string | null,
    status: Department['status'] = 'ACTIVE',
  ): DepartmentRow => ({
    id,
    name,
    description,
    siteId,
    managerEmployeeId,
    status,
    createdAt: T0,
    updatedAt: T0,
  });

  return [
    department(
      DEPARTMENT_IDS.operations,
      'Operations',
      'Day-to-day site operations.',
      SITE_IDS.headOffice,
      employeeId(2),
    ),
    department(
      DEPARTMENT_IDS.security,
      'Security',
      'Control room and guarding.',
      SITE_IDS.headOffice,
      employeeId(7),
    ),
    department(
      DEPARTMENT_IDS.hr,
      'Human Resources',
      'People operations and payroll liaison.',
      SITE_IDS.headOffice,
      employeeId(1),
    ),
    department(
      DEPARTMENT_IDS.facilities,
      'Facilities',
      'Warehouse and building upkeep.',
      SITE_IDS.warehouse,
      employeeId(8),
    ),
    department(DEPARTMENT_IDS.it, 'IT', null, null, employeeId(6)),
    department(DEPARTMENT_IDS.legacy, 'Legacy Projects', 'Closed in 2026.', null, null, 'ARCHIVED'),
  ];
});

export type EmployeeRow = Omit<Employee, 'department' | 'manager' | 'site' | 'user' | 'currentShift'>;

interface SeedPerson {
  first: string;
  last: string;
  title: string;
  department: keyof typeof DEPARTMENT_IDS;
  site: keyof typeof SITE_IDS | null;
  manager: number | null;
  user?: keyof typeof USER_IDS;
  status?: Employee['status'];
}

const PEOPLE: SeedPerson[] = [
  {
    first: 'Arjun',
    last: 'Mehta',
    title: 'HR Administrator',
    department: 'hr',
    site: 'headOffice',
    manager: null,
    user: 'admin',
  },
  {
    first: 'Maya',
    last: 'Fernandes',
    title: 'Operations Manager',
    department: 'operations',
    site: 'headOffice',
    manager: null,
    user: 'manager',
  },
  {
    first: 'Omar',
    last: 'Sheikh',
    title: 'Control Room Operator',
    department: 'security',
    site: 'headOffice',
    manager: 7,
    user: 'operator',
  },
  {
    first: 'Elena',
    last: 'Dsouza',
    title: 'Operations Associate',
    department: 'operations',
    site: 'headOffice',
    manager: 2,
    user: 'employee',
  },
  {
    first: 'Nikhil',
    last: 'Verma',
    title: 'Operations Trainee',
    department: 'operations',
    site: 'headOffice',
    manager: 2,
    user: 'newhire',
  },
  {
    first: 'Meera',
    last: 'Iyer',
    title: 'IT Lead',
    department: 'it',
    site: 'headOffice',
    manager: null,
    user: 'mfa',
  },
  {
    first: 'Kabir',
    last: 'Anand',
    title: 'Security Supervisor',
    department: 'security',
    site: 'headOffice',
    manager: null,
  },
  {
    first: 'Sana',
    last: 'Qureshi',
    title: 'Facilities Manager',
    department: 'facilities',
    site: 'warehouse',
    manager: null,
  },
  {
    first: 'Rohan',
    last: 'Pillai',
    title: 'Operations Associate',
    department: 'operations',
    site: 'headOffice',
    manager: 2,
  },
  {
    first: 'Tara',
    last: 'Bose',
    title: 'Operations Associate',
    department: 'operations',
    site: 'headOffice',
    manager: 2,
  },
  {
    first: 'Vikram',
    last: 'Shetty',
    title: 'Shift Lead',
    department: 'operations',
    site: 'warehouse',
    manager: 2,
  },
  {
    first: 'Leela',
    last: 'Menon',
    title: 'Dispatcher',
    department: 'operations',
    site: 'warehouse',
    manager: 11,
  },
  {
    first: 'Farhan',
    last: 'Ali',
    title: 'Security Guard',
    department: 'security',
    site: 'headOffice',
    manager: 7,
  },
  {
    first: 'Divya',
    last: 'Reddy',
    title: 'Security Guard',
    department: 'security',
    site: 'warehouse',
    manager: 7,
  },
  {
    first: 'Imran',
    last: 'Khan',
    title: 'Security Guard',
    department: 'security',
    site: 'warehouse',
    manager: 7,
  },
  { first: 'Nisha', last: 'Patel', title: 'HR Executive', department: 'hr', site: 'headOffice', manager: 1 },
  {
    first: 'Gaurav',
    last: 'Joshi',
    title: 'Maintenance Technician',
    department: 'facilities',
    site: 'warehouse',
    manager: 8,
  },
  {
    first: 'Asha',
    last: 'Kulkarni',
    title: 'Maintenance Technician',
    department: 'facilities',
    site: 'warehouse',
    manager: 8,
  },
  {
    first: 'Zoya',
    last: 'Mirza',
    title: 'Systems Engineer',
    department: 'it',
    site: 'headOffice',
    manager: 6,
  },
  {
    first: 'Harsh',
    last: 'Gupta',
    title: 'Support Engineer',
    department: 'it',
    site: 'headOffice',
    manager: 6,
  },
  {
    first: 'Pooja',
    last: 'Sharma',
    title: 'Operations Associate',
    department: 'operations',
    site: 'headOffice',
    manager: 2,
    status: 'INACTIVE',
  },
  {
    first: 'Dev',
    last: 'Malhotra',
    title: 'Security Guard',
    department: 'security',
    site: 'headOffice',
    manager: 7,
    status: 'TERMINATED',
  },
  {
    first: 'Ritu',
    last: 'Saxena',
    title: 'Receptionist',
    department: 'operations',
    site: 'headOffice',
    manager: 2,
  },
  {
    first: 'Aman',
    last: 'Chopra',
    title: 'Storekeeper',
    department: 'facilities',
    site: 'warehouse',
    manager: 8,
  },
  {
    first: 'Kavya',
    last: 'Nambiar',
    title: 'Operations Associate',
    department: 'operations',
    site: 'warehouse',
    manager: 11,
  },
  { first: 'Yusuf', last: 'Pathan', title: 'Driver', department: 'facilities', site: null, manager: 8 },
];

export const employees = defineCollection<EmployeeRow>('employees', () =>
  PEOPLE.map((person, index): EmployeeRow => {
    const n = index + 1;
    const hireMonth = String((index % 12) + 1).padStart(2, '0');
    const hireDay = String((index % 27) + 1).padStart(2, '0');
    const created = `2026-01-${String((index % 20) + 5).padStart(2, '0')}T05:00:00.000Z`;
    return {
      id: employeeId(n),
      employeeCode: `EMP-${String(n).padStart(4, '0')}`,
      firstName: person.first,
      lastName: person.last,
      email: `${person.first}.${person.last}@example.test`.toLowerCase(),
      phone: index % 4 === 3 ? null : `+91 90000 ${String(10000 + n * 137).slice(0, 5)}`,
      jobTitle: person.title,
      status: person.status ?? 'ACTIVE',
      hireDate: `${2019 + (index % 6)}-${hireMonth}-${hireDay}`,
      // Relative to the mock clock, like every date the screens compare with "today".
      terminationDate: person.status === 'TERMINATED' ? addCalendarDays(mockToday(), -60) : null,
      departmentId: DEPARTMENT_IDS[person.department],
      managerId: person.manager ? employeeId(person.manager) : null,
      siteId: person.site ? SITE_IDS[person.site] : null,
      userId: person.user ? USER_IDS[person.user] : null,
      createdAt: created,
      updatedAt: created,
    };
  }),
);

export type ShiftRow = Omit<Shift, 'assignedEmployeeCount'>;

export const shifts = defineCollection<ShiftRow>('shifts', () => [
  {
    id: SHIFT_IDS.day,
    name: 'Day Shift',
    startLocalTime: '09:00',
    endLocalTime: '17:30',
    isOvernight: false,
    workDays: [1, 2, 3, 4, 5],
    lateGraceMinutes: 10,
    breakPolicy: { paidBreakTypes: ['REST'], paidBreakMinutesCap: 30 },
    scheduledMinutes: 510,
    status: 'ACTIVE',
    createdAt: T0,
    updatedAt: T0,
  },
  {
    id: SHIFT_IDS.night,
    name: 'Night Shift',
    startLocalTime: '22:00',
    endLocalTime: '06:00',
    isOvernight: true,
    workDays: [1, 2, 3, 4, 5, 6],
    lateGraceMinutes: 5,
    breakPolicy: { paidBreakTypes: ['REST', 'MEAL'], paidBreakMinutesCap: 45 },
    scheduledMinutes: 480,
    status: 'ACTIVE',
    createdAt: T0,
    updatedAt: T0,
  },
  {
    id: SHIFT_IDS.weekend,
    name: 'Weekend Cover',
    startLocalTime: '10:00',
    endLocalTime: '16:00',
    isOvernight: false,
    workDays: [6, 7],
    lateGraceMinutes: 15,
    breakPolicy: { paidBreakTypes: [], paidBreakMinutesCap: null },
    scheduledMinutes: 360,
    status: 'ACTIVE',
    createdAt: T0,
    updatedAt: T0,
  },
]);

export type ShiftAssignmentRow = Omit<ShiftAssignment, 'shift'>;

export const shiftAssignments = defineCollection<ShiftAssignmentRow>('shiftAssignments', () => {
  const rows: ShiftAssignmentRow[] = [];
  let n = 1;
  // Dated from the mock clock, not the calendar: whatever "today" is, everyone has been on
  // their shift for most of a year and the reassigned ones changed about half a year ago.
  const today = mockToday();
  const firstDay = addCalendarDays(today, -330);
  const changeDay = addCalendarDays(today, -180);
  PEOPLE.forEach((person, index) => {
    const id = employeeId(index + 1);
    if (person.status === 'TERMINATED') return;
    // Every third employee has no shift, so "no current shift" states are visible.
    if (index % 9 === 8) return;
    const night = person.department === 'security' && index % 2 === 0;
    if (index % 5 === 3) {
      // A closed earlier assignment followed by the current one.
      rows.push({
        id: seedId(0x8, n++),
        employeeId: id,
        shiftId: SHIFT_IDS.weekend,
        effectiveFrom: firstDay,
        effectiveTo: addCalendarDays(changeDay, -1),
        createdAt: T0,
      });
      rows.push({
        id: seedId(0x8, n++),
        employeeId: id,
        shiftId: night ? SHIFT_IDS.night : SHIFT_IDS.day,
        effectiveFrom: changeDay,
        effectiveTo: null,
        createdAt: `${addCalendarDays(changeDay, -7)}T06:00:00.000Z`,
      });
      return;
    }
    rows.push({
      id: seedId(0x8, n++),
      employeeId: id,
      shiftId: night ? SHIFT_IDS.night : SHIFT_IDS.day,
      effectiveFrom: firstDay,
      effectiveTo: null,
      createdAt: T0,
    });
  });
  return rows;
});

/* ------------------------------------------------------------------ */
/* Derived views                                                       */
/* ------------------------------------------------------------------ */

export function mockToday(): string {
  return todayInTimeZone(getOrganization().timezone);
}

/** The assignment in effect on `date` (calendar date), if any. */
export function assignmentOn(employeeIdValue: string, date: string): ShiftAssignmentRow | undefined {
  return shiftAssignments.find(
    (row) =>
      row.employeeId === employeeIdValue &&
      row.effectiveFrom <= date &&
      (row.effectiveTo === null || row.effectiveTo >= date),
  );
}

export function serializeShift(row: ShiftRow): Shift {
  const today = mockToday();
  const assigned = new Set(
    shiftAssignments
      .filter(
        (assignment) =>
          assignment.shiftId === row.id &&
          (assignment.effectiveTo === null || assignment.effectiveTo >= today),
      )
      .map((assignment) => assignment.employeeId),
  );
  return { ...row, assignedEmployeeCount: assigned.size };
}

export function serializeAssignment(row: ShiftAssignmentRow): ShiftAssignment {
  const shift = shifts.get(row.shiftId);
  return {
    ...row,
    shift: {
      id: row.shiftId,
      name: shift?.name ?? 'Unknown shift',
      startLocalTime: shift?.startLocalTime ?? '00:00',
      endLocalTime: shift?.endLocalTime ?? '00:00',
    },
  };
}

export function serializeEmployee(row: EmployeeRow): Employee {
  const department = departments.get(row.departmentId);
  const manager = employees.get(row.managerId);
  const site = sites.get(row.siteId);
  const user = users.get(row.userId);
  const assignment = assignmentOn(row.id, mockToday());
  const shift = assignment ? shifts.get(assignment.shiftId) : undefined;
  return {
    ...row,
    department: department ? { id: department.id, name: department.name } : null,
    manager: manager ? { id: manager.id, firstName: manager.firstName, lastName: manager.lastName } : null,
    site: site ? { id: site.id, name: site.name } : null,
    user: user ? { id: user.id, email: user.email, status: user.status } : null,
    currentShift:
      assignment && shift
        ? {
            assignmentId: assignment.id,
            shiftId: shift.id,
            name: shift.name,
            startLocalTime: shift.startLocalTime,
            endLocalTime: shift.endLocalTime,
          }
        : null,
  };
}

export function serializeDepartment(row: DepartmentRow): Department {
  const manager = employees.get(row.managerEmployeeId);
  return {
    ...row,
    manager: manager ? { id: manager.id, firstName: manager.firstName, lastName: manager.lastName } : null,
    employeeCount: employees.filter(
      (employee) => employee.departmentId === row.id && employee.status === 'ACTIVE',
    ).length,
  };
}
