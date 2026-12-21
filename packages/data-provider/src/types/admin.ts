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

/** Query params for `GET /api/admin/config/catalog`; omit both to read the Base scope. */
export type AdminModelCatalogParams = {
  principalType?: 'role' | 'group' | 'user';
  principalId?: string;
};

/** Models a config scope serves, as `GET /api/admin/config/catalog` reports them. */
export type AdminModelCatalogEntry = {
  served: string[];
  configured?: string[];
  defaults?: string[];
};

/** The models part of `GET /api/admin/config/catalog`. */
export type AdminConfigCatalogResponse = {
  principalType: string;
  principalId: string;
  models?: Record<string, AdminModelCatalogEntry>;
};

/** A model entry in a custom endpoint's `models.default`, before the client flattens names. */
export type AdminCustomModelItem = string | { name: string; [key: string]: unknown };

/** A custom endpoint definition in a resolved config; secrets are redacted by reads. */
export type AdminResolvedCustomEndpoint = {
  name?: string;
  models?: {
    default?: AdminCustomModelItem[];
    fetch?: boolean;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

/** A model spec in a resolved config. */
export type AdminResolvedModelSpec = {
  name?: string;
  preset?: {
    endpoint?: string;
    model?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

/** The sections this feature reads from `GET /api/admin/config/resolved/...`. */
export type AdminResolvedConfig = {
  endpoints?: {
    custom?: AdminResolvedCustomEndpoint[];
    [key: string]: unknown;
  };
  modelSpecs?: {
    list?: AdminResolvedModelSpec[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

/** `GET /api/admin/config/resolved/:principalType/:principalId` (only the resolved tree is typed here). */
export type AdminResolvedConfigResponse = {
  resolved?: AdminResolvedConfig;
  [key: string]: unknown;
};

/** A user's own config profile as `GET /api/admin/config/user/:id` returns it. */
export type AdminConfigDocument = {
  overrides?: {
    endpoints?: {
      custom?: AdminResolvedCustomEndpoint[];
      [key: string]: unknown;
    };
    modelSpecs?: {
      list?: AdminResolvedModelSpec[];
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  tombstones?: string[];
  revision?: string;
  [key: string]: unknown;
};

/** `GET /api/admin/config/:principalType/:principalId`; `config` is null when no profile exists. */
export type AdminConfigDocumentResponse = {
  config: AdminConfigDocument | null;
};

/** One write in `POST /api/admin/config/:principalType/:principalId/changes`. */
export type AdminConfigChangeOp = (
  | { fieldPath: string; segments?: never }
  | { segments: string[]; fieldPath?: never }
) &
  (
    | { op: 'set'; value: unknown }
    | { op: 'unset' }
    | { op: 'tombstone' }
    | { op: 'upsertEntry'; entry: Record<string, unknown> }
    | { op: 'removeEntry'; key: string }
    | { op: 'rename'; from: string; to: string }
  );

/** `POST /api/admin/config/:principalType/:principalId/changes` request body. */
export type AdminConfigChangesRequest = {
  ops: AdminConfigChangeOp[];
  expectedRevision?: string;
  dryRun?: boolean;
};

/** `POST /api/admin/config/:principalType/:principalId/changes` response (fields used by callers). */
export type AdminConfigChangesResponse = {
  revision: string | null;
  written: boolean;
  dryRun: boolean;
  applied: Array<{ opIndex: number; op: string; segments: string[]; key?: string }>;
  unchanged: Array<{ opIndex: number; op: string; segments: string[]; key?: string }>;
  [key: string]: unknown;
};
