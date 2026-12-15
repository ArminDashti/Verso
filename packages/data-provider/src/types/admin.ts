/** Full user info returned by `GET /api/admin/users`. */
export type AdminUserListItem = {
  id: string;
  name: string;
  username: string;
  email: string;
  avatar: string;
  role: string;
  provider: string;
  createdAt?: string;
  updatedAt?: string;
};

/** `GET /api/admin/users` response (offset-paginated). */
export type AdminUserListResponse = {
  users: AdminUserListItem[];
  total: number;
  limit: number;
  offset: number;
};

/** Minimal user info returned by `GET /api/admin/users/search`. */
export type AdminUserSearchResult = {
  id: string;
  name: string;
  email: string;
  username?: string;
  avatarUrl?: string;
};

/** `GET /api/admin/users/search` response. */
export type AdminUserSearchResponse = {
  users: AdminUserSearchResult[];
  total: number;
  capped: boolean;
};

/** URL params for `GET /api/admin/users`. */
export type AdminUserListParams = {
  limit?: number;
  offset?: number;
};

/** URL params for `GET /api/admin/users/search`. */
export type AdminUserSearchParams = {
  q: string;
  limit?: number;
};
