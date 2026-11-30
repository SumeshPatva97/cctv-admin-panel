import { useQuery } from '@tanstack/react-query';
import { api } from '@/services/api';
import { qk } from '@/services/query/queryKeys';
import type {
  CreateSiteRequest,
  Organization,
  Site,
  UpdateOrganizationRequest,
  UpdateSiteRequest,
} from '@/types/api';

export function useOrganization() {
  return useQuery({
    queryKey: qk.organization.detail('current'),
    queryFn: ({ signal }) => api.get<Organization>('/organization', { signal }),
  });
}

export const settingsApi = {
  updateOrganization: (body: UpdateOrganizationRequest) => api.patch<Organization>('/organization', body),
  createSite: (body: CreateSiteRequest) => api.post<Site>('/sites', body),
  updateSite: (siteId: string, body: UpdateSiteRequest) => api.patch<Site>(`/sites/${siteId}`, body),
};
