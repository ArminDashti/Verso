import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { QueryKeys, dataService, SystemRoles } from 'librechat-data-provider';
import type {
  QueryObserverResult,
  UseMutationResult,
  UseQueryOptions,
} from '@tanstack/react-query';
import type * as t from 'librechat-data-provider';

/** One page of `GET /api/admin/users` (newest first). */
export const useAdminUsersQuery = (
  params: t.AdminUserListParams = {},
  config?: UseQueryOptions<t.AdminUserListResponse>,
): QueryObserverResult<t.AdminUserListResponse> => {
  return useQuery<t.AdminUserListResponse>(
    [QueryKeys.adminUsers, params.limit ?? 20, params.offset ?? 0],
    () => dataService.listAdminUsers(params),
    {
      retry: false,
      refetchOnWindowFocus: false,
      ...config,
    },
  );
};

/** `GET /api/admin/users/search` — active once the query reaches the server's 2-char minimum. */
export const useAdminUserSearchQuery = (
  q: string,
  config?: UseQueryOptions<t.AdminUserSearchResponse>,
): QueryObserverResult<t.AdminUserSearchResponse> => {
  const query = q.trim();
  return useQuery<t.AdminUserSearchResponse>(
    [QueryKeys.adminUsers, 'search', query],
    () => dataService.searchAdminUsers({ q: query, limit: 50 }),
    {
      retry: false,
      enabled: query.length >= 2,
      ...config,
    },
  );
};

/** Deletes a user and everything they own via the server erasure cascade. */
export const useDeleteAdminUserMutation = (options?: {
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
}): UseMutationResult<{ message: string }, unknown, string> => {
  const queryClient = useQueryClient();
  return useMutation((userId: string) => dataService.deleteAdminUser(userId), {
    onSuccess: () => {
      void queryClient.invalidateQueries([QueryKeys.adminUsers]);
      options?.onSuccess?.();
    },
    onError: (error) => {
      options?.onError?.(error);
    },
  });
};

export type SetAdminUserRoleVars = {
  userId: string;
  /** Role the user holds now; removing from it resets them to `USER`. */
  currentRole: string;
  role: string;
};

/**
 * Moves a user to another role. Assigning `ADMIN` or a custom role goes through that role's
 * members endpoint (a single-role write, which also ends the previous membership); assigning
 * `USER` removes them from their current role, which the server resets to `USER`.
 */
export const useSetAdminUserRoleMutation = (options?: {
  onSuccess?: () => void;
  onError?: (error: unknown) => void;
}): UseMutationResult<{ success: boolean }, unknown, SetAdminUserRoleVars> => {
  const queryClient = useQueryClient();
  return useMutation(
    ({ userId, currentRole, role }: SetAdminUserRoleVars) =>
      role === SystemRoles.USER
        ? dataService.removeAdminRoleMember(currentRole, userId)
        : dataService.addAdminRoleMember(role, userId),
    {
      onSuccess: () => {
        void queryClient.invalidateQueries([QueryKeys.adminUsers]);
        void queryClient.invalidateQueries([QueryKeys.rolesList]);
        options?.onSuccess?.();
      },
      onError: (error) => {
        options?.onError?.(error);
      },
    },
  );
};
