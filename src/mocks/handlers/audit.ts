import { http } from 'msw';
import { fromZonedTime } from 'date-fns-tz';
import { auditLogs, serializeAudit } from '../db/seeds/audit';
import { getOrganization } from '../db/seeds/identity';
import { Validator, apiUrl, matchesText, paginate, route } from '../http';

/** `from`/`to` accept a calendar date (whole day in the organization timezone) or an ISO timestamp. */
function bound(value: string | null, endOfDay: boolean): number | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const start = fromZonedTime(`${value}T00:00:00`, getOrganization().timezone).getTime();
    return endOfDay ? start + 86_400_000 - 1 : start;
  }
  const time = Date.parse(value);
  return Number.isNaN(time) ? Number.NaN : time;
}

export const handlers = [
  http.get(
    apiUrl('/audit-logs'),
    route({ anyOf: ['audit:read'], orgWide: true }, ({ query }) => {
      const validator = new Validator({});
      const from = bound(query.get('from'), false);
      const to = bound(query.get('to'), true);
      if (Number.isNaN(from)) validator.fail('from', 'Must be a date or timestamp');
      if (Number.isNaN(to)) validator.fail('to', 'Must be a date or timestamp');
      if (from !== null && to !== null && from > to) validator.fail('to', 'Must not be before "from"');
      validator.assert();

      const actorUserId = query.get('actorUserId');
      const action = query.get('action');
      const entityType = query.get('entityType');
      const entityId = query.get('entityId');
      const q = query.get('q');

      const rows = auditLogs
        .filter((row) => {
          const at = Date.parse(row.createdAt);
          return (
            (from === null || at >= from) &&
            (to === null || at <= to) &&
            (!actorUserId || row.actorUserId === actorUserId) &&
            (!action || row.action === action) &&
            (!entityType || row.entityType === entityType) &&
            (!entityId || row.entityId === entityId)
          );
        })
        .map(serializeAudit)
        .filter((row) =>
          matchesText(
            q,
            row.action,
            row.entityType,
            row.entityId,
            row.actor?.fullName,
            row.actor?.email,
            row.requestId,
          ),
        );

      return paginate(rows, query, {
        sortable: { createdAt: (row) => row.createdAt },
        defaultSort: 'createdAt:desc',
      });
    }),
  ),
];
