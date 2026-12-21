import { useEffect, useMemo, useRef, useState } from 'react';
import { SystemRoles } from 'librechat-data-provider';
import { ChevronLeft, ChevronRight, Cpu, Trash2 } from 'lucide-react';
import {
  AnimatedSearchInput,
  Button,
  Label,
  OGDialog,
  OGDialogTemplate,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  fieldBase,
  useToastContext,
} from '@librechat/client';
import type { AdminUserListItem } from 'librechat-data-provider';
import {
  useAdminUserSearchQuery,
  useAdminUsersQuery,
  useDeleteAdminUserMutation,
  useListRoles,
  useSetAdminUserRoleMutation,
} from '~/data-provider';
import { useAuthContext, useLocalize } from '~/hooks';
import UserModelsDialog from './UserModelsDialog';

const PAGE_SIZE = 20;

type RowUser = {
  id: string;
  name: string;
  username?: string;
  email: string;
  avatar?: string;
  /** Absent on search results, which carry no role/provider/createdAt. */
  role?: string;
  provider?: string;
  createdAt?: string;
};

function Avatar({ user }: { user: RowUser }) {
  if (user.avatar) {
    return (
      <img
        src={user.avatar}
        alt=""
        className="size-8 shrink-0 rounded-full object-cover"
        loading="lazy"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="bg-surface-secondary text-text-secondary flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-medium"
    >
      {(user.name || user.email || '?').charAt(0).toUpperCase()}
    </span>
  );
}

export default function Users() {
  const localize = useLocalize();
  const { user: currentUser } = useAuthContext();
  const { showToast } = useToastContext();

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [deleting, setDeleting] = useState<RowUser | null>(null);
  const [managingModels, setManagingModels] = useState<RowUser | null>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const modelsRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput);
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const searching = search.trim().length >= 2;
  const listQuery = useAdminUsersQuery({ limit: PAGE_SIZE, offset }, { enabled: !searching });
  const searchQuery = useAdminUserSearchQuery(search, { enabled: searching });
  const rolesQuery = useListRoles();

  const roleOptions = useMemo(() => {
    const names = new Set<string>([SystemRoles.USER, SystemRoles.ADMIN]);
    for (const role of rolesQuery.data?.roles ?? []) {
      if (role?.name) {
        names.add(role.name);
      }
    }
    return Array.from(names);
  }, [rolesQuery.data]);

  const deleteMutation = useDeleteAdminUserMutation({
    onSuccess: () => {
      showToast({ status: 'success', message: localize('com_admin_user_deleted') });
    },
    onError: () => {
      showToast({ status: 'error', message: localize('com_admin_user_delete_error') });
    },
  });

  const setRoleMutation = useSetAdminUserRoleMutation({
    onSuccess: () => {
      showToast({ status: 'success', message: localize('com_admin_role_updated') });
    },
    onError: () => {
      showToast({ status: 'error', message: localize('com_admin_role_update_error') });
    },
  });

  const users: RowUser[] = useMemo(() => {
    if (searching) {
      return (searchQuery.data?.users ?? []).map((user) => ({
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        avatar: user.avatarUrl,
      }));
    }
    return (listQuery.data?.users ?? []) as AdminUserListItem[];
  }, [searching, searchQuery.data, listQuery.data]);

  const total = listQuery.data?.total ?? 0;
  const isLoading = searching ? searchQuery.isLoading : listQuery.isLoading;
  const isError = searching ? searchQuery.isError : listQuery.isError;

  /** Deleting the last row of a page beyond the first would strand the list on an empty page. */
  useEffect(() => {
    if (!searching && offset > 0 && total > 0 && listQuery.data && users.length === 0) {
      setOffset((value) => Math.max(0, value - PAGE_SIZE));
    }
  }, [searching, offset, total, listQuery.data, users.length]);

  const currentUserId = currentUser?.id;

  return (
    <div>
      <div className="max-w-md">
        <AnimatedSearchInput
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder={localize('com_admin_search_users')}
          isSearching={searching}
        />
      </div>

      {isLoading && (
        <p role="status" className="text-text-secondary mt-8 flex items-center gap-2 text-sm">
          <Spinner className="size-4" />
          {localize('com_ui_loading')}
        </p>
      )}
      {!isLoading && isError && (
        <p role="alert" className="text-text-destructive mt-8 text-sm">
          {localize('com_admin_user_delete_error')}
        </p>
      )}
      {!isLoading && !isError && users.length === 0 && (
        <p className="text-text-secondary mt-8 text-sm">{localize('com_admin_no_users')}</p>
      )}
      {!isLoading && !isError && users.length > 0 && (
        <>
          <Table className="mt-4">
            <TableHeader>
              <TableRow>
                <TableHead>{localize('com_admin_users')}</TableHead>
                <TableHead>{localize('com_admin_role')}</TableHead>
                <TableHead className="hidden md:table-cell">
                  {localize('com_admin_provider')}
                </TableHead>
                <TableHead className="hidden md:table-cell">
                  {localize('com_admin_created')}
                </TableHead>
                <TableHead>
                  <span className="sr-only">{localize('com_ui_delete')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => {
                const isSelf = user.id === currentUserId;
                return (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <Avatar user={user} />
                        <div className="min-w-0">
                          <p className="text-text-primary truncate text-sm font-medium">
                            {user.name || user.username || user.email}
                            {isSelf && (
                              <span className="text-text-secondary ml-2 text-xs font-normal">
                                ({localize('com_admin_you')})
                              </span>
                            )}
                          </p>
                          <p className="text-text-secondary truncate text-xs">{user.email}</p>
                          {user.username && (
                            <p className="text-text-secondary truncate text-xs">@{user.username}</p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      {user.role ? (
                        <>
                          <Label htmlFor={`role-${user.id}`} className="sr-only">
                            {localize('com_admin_role')} · {user.email}
                          </Label>
                          <select
                            id={`role-${user.id}`}
                            className={fieldBase}
                            value={user.role}
                            disabled={isSelf || setRoleMutation.isLoading}
                            onChange={(event) => {
                              const role = event.target.value;
                              if (role === user.role) {
                                return;
                              }
                              setRoleMutation.mutate({
                                userId: user.id,
                                currentRole: user.role as string,
                                role,
                              });
                            }}
                          >
                            {!roleOptions.includes(user.role) && (
                              <option value={user.role}>{user.role}</option>
                            )}
                            {roleOptions.map((role) => (
                              <option key={role} value={role}>
                                {role}
                              </option>
                            ))}
                          </select>
                        </>
                      ) : (
                        <span className="text-text-secondary text-sm">—</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <span className="text-text-secondary">{user.provider ?? '—'}</span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <span className="text-text-secondary">
                        {user.createdAt ? new Date(user.createdAt).toLocaleDateString() : '—'}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-button-sm"
                          aria-label={`${localize('com_admin_manage_models')} ${user.email}`}
                          onClick={(event) => {
                            modelsRef.current = event.currentTarget;
                            setManagingModels(user);
                          }}
                        >
                          <Cpu className="text-text-secondary size-4" aria-hidden="true" />
                        </Button>
                        {!isSelf && (
                          <Button
                            ref={deleteRef}
                            type="button"
                            variant="ghost"
                            size="icon-button-sm"
                            aria-label={`${localize('com_ui_delete')} ${user.email}`}
                            onClick={() => setDeleting(user)}
                          >
                            <Trash2 className="text-text-destructive size-4" aria-hidden="true" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          {!searching && total > PAGE_SIZE && (
            <div className="mt-4 flex items-center justify-between">
              <p className="text-text-secondary text-sm">
                {total > 0 ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} / ${total}` : ''}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={offset === 0}
                  onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                  {localize('com_admin_previous')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset((value) => value + PAGE_SIZE)}
                >
                  {localize('com_ui_next')}
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <OGDialog
        open={deleting != null}
        onOpenChange={(open) => {
          if (!open) {
            setDeleting(null);
          }
        }}
        triggerRef={deleteRef}
      >
        <OGDialogTemplate
          showCloseButton={false}
          title={localize('com_ui_delete')}
          className="max-w-[28.125rem]"
          main={
            deleting && (
              <p className="text-text-primary text-start text-sm">
                {localize('com_admin_delete_user_confirm', {
                  name: deleting.name || deleting.email,
                  email: deleting.email,
                })}
              </p>
            )
          }
          selection={{
            selectHandler: () => {
              if (deleting && !deleteMutation.isLoading) {
                deleteMutation.mutate(deleting.id, {
                  onSuccess: () => setDeleting(null),
                });
              }
            },
            selectClasses:
              'bg-surface-destructive hover:bg-surface-destructive-hover transition-colors duration-200 text-text-on-status',
            selectText: localize('com_ui_delete'),
          }}
        />
      </OGDialog>

      {managingModels && (
        <UserModelsDialog
          key={managingModels.id}
          user={managingModels}
          triggerRef={modelsRef}
          onClose={() => setManagingModels(null)}
        />
      )}
    </div>
  );
}
