import { http } from 'msw';
import { isValidTimeZone } from '@/lib/datetime';
import type { OrganizationSettings, Site } from '@/types/api';
import { recordAudit } from '../db/seeds/audit';
import { getOrganization, organization, sites } from '../db/seeds/identity';
import { employees } from '../db/seeds/workforce';
import { newId, nowIso } from '../db/store';
import { Validator, apiUrl, created, errors, matchesText, ok, paginate, route } from '../http';

function validateTimezone(validator: Validator, value: string | null | undefined) {
  if (typeof value === 'string' && !isValidTimeZone(value)) validator.fail('timezone', 'Unknown timezone');
}

export const handlers = [
  http.get(
    apiUrl('/organization'),
    route({ anyOf: ['settings:read'], orgWide: true }, () => ok(getOrganization())),
  ),

  http.patch(
    apiUrl('/organization'),
    route({ anyOf: ['settings:manage'], orgWide: true }, ({ body, user, requestId }) => {
      const org = getOrganization();
      const validator = new Validator(body);
      const name = body.name === undefined ? undefined : validator.string('name', { min: 2, max: 120 });
      const timezone = body.timezone === undefined ? undefined : validator.string('timezone');
      validateTimezone(validator, timezone);

      const settings = (body.settings ?? {}) as Partial<OrganizationSettings>;
      const integer = (key: 'defaultLateGraceMinutes' | 'auditRetentionDays', min: number, max: number) => {
        const value = settings[key];
        if (value === undefined) return;
        if (!Number.isInteger(value) || value < min || value > max) {
          validator.fail(`settings.${key}`, `Must be a whole number between ${min} and ${max}`);
        }
      };
      integer('defaultLateGraceMinutes', 0, 240);
      integer('auditRetentionDays', 30, 3650);
      if (settings.cameraNoticeText !== undefined && settings.cameraNoticeText.length > 500) {
        validator.fail('settings.cameraNoticeText', 'Must be at most 500 characters');
      }
      if (
        settings.enforceMfaForPrivilegedRoles !== undefined &&
        typeof settings.enforceMfaForPrivilegedRoles !== 'boolean'
      ) {
        validator.fail('settings.enforceMfaForPrivilegedRoles', 'Must be true or false');
      }
      validator.assert();

      const updated = organization.update(org.id, {
        ...(name !== undefined ? { name } : {}),
        ...(timezone !== undefined ? { timezone } : {}),
        settings: { ...org.settings, ...settings },
      })!;
      recordAudit(
        user,
        'organization.updated',
        'organization',
        org.id,
        { changed: Object.keys(body) },
        requestId,
      );
      return ok(updated);
    }),
  ),

  http.get(
    apiUrl('/sites'),
    // Also readable for pickers by anyone who can read cameras, employees or users (§9a).
    route({ anyOf: ['sites:read', 'cameras:read', 'employees:read', 'users:read'] }, ({ query }) => {
      const status = query.get('status');
      const rows = sites.filter(
        (site) => (!status || site.status === status) && matchesText(query.get('q'), site.name, site.address),
      );
      return paginate(rows, query, {
        sortable: { name: (site) => site.name, createdAt: (site) => site.createdAt },
        defaultSort: 'name:asc',
      });
    }),
  ),

  http.post(
    apiUrl('/sites'),
    route({ anyOf: ['sites:manage'], orgWide: true }, ({ body, user, requestId }) => {
      const validator = new Validator(body);
      const name = validator.string('name', { min: 2, max: 120 });
      const address = validator.nullableString('address', { max: 300 });
      const timezone = validator.nullableString('timezone');
      validateTimezone(validator, timezone);
      validator.assert();
      if (sites.find((site) => site.name.toLowerCase() === name!.toLowerCase())) {
        throw errors.conflict('A site with this name already exists', [
          { path: 'name', message: 'A site with this name already exists' },
        ]);
      }
      const now = nowIso();
      const site: Site = {
        id: newId(),
        name: name!,
        address: address ?? null,
        timezone: timezone ?? null,
        status: 'ACTIVE',
        createdAt: now,
        updatedAt: now,
      };
      sites.insert(site);
      recordAudit(user, 'site.created', 'site', site.id, { name: site.name }, requestId);
      return created(site);
    }),
  ),

  http.get(
    apiUrl('/sites/:siteId'),
    route({ anyOf: ['sites:read', 'cameras:read', 'employees:read', 'users:read'] }, ({ params }) => {
      const site = sites.get(params.siteId);
      if (!site) throw errors.notFound('Site');
      return ok(site);
    }),
  ),

  http.patch(
    apiUrl('/sites/:siteId'),
    route({ anyOf: ['sites:manage'], orgWide: true }, ({ params, body, user, requestId }) => {
      const site = sites.get(params.siteId);
      if (!site) throw errors.notFound('Site');
      const validator = new Validator(body);
      const name = body.name === undefined ? undefined : validator.string('name', { min: 2, max: 120 });
      const address = validator.nullableString('address', { max: 300 });
      const timezone = validator.nullableString('timezone');
      validateTimezone(validator, timezone);
      const status = validator.oneOf('status', ['ACTIVE', 'ARCHIVED'] as const, { optional: true });
      validator.assert();
      if (
        name &&
        sites.find((other) => other.id !== site.id && other.name.toLowerCase() === name.toLowerCase())
      ) {
        throw errors.conflict('A site with this name already exists', [
          { path: 'name', message: 'A site with this name already exists' },
        ]);
      }
      if (status === 'ARCHIVED' && site.status !== 'ARCHIVED') {
        const active = employees.filter(
          (employee) => employee.siteId === site.id && employee.status === 'ACTIVE',
        ).length;
        if (active > 0) {
          throw errors.conflict(
            `This site still has ${active} active employee${active === 1 ? '' : 's'}. Move them to another site first.`,
          );
        }
      }
      const updated = sites.update(site.id, {
        ...(name !== undefined ? { name } : {}),
        ...(address !== undefined ? { address } : {}),
        ...(timezone !== undefined ? { timezone } : {}),
        ...(status !== undefined ? { status } : {}),
        updatedAt: nowIso(),
      })!;
      recordAudit(user, 'site.updated', 'site', site.id, { changed: Object.keys(body) }, requestId);
      return ok(updated);
    }),
  ),
];
