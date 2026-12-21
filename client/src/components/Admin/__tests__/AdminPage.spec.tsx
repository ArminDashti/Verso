import React from 'react';
import '@testing-library/jest-dom/extend-expect';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminPage from '../AdminPage';

const mockDeleteMutate = jest.fn();
const mockSetRoleMutate = jest.fn();
const mockUpdateSkillMutate = jest.fn();
const mockUpdateUserModelsMutate = jest.fn();
let mockUser: { id: string; role: string } | null = { id: 'u1', role: 'ADMIN' };

jest.mock('@librechat/client', () => ({
  ...jest.requireActual('@librechat/client'),
  useToastContext: () => ({ showToast: jest.fn() }),
}));

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string, vars?: Record<string, string>) =>
    vars ? `${key}:${Object.values(vars).join(',')}` : key,
  useAuthContext: () => ({ user: mockUser }),
}));

jest.mock('~/data-provider', () => ({
  useAdminUsersQuery: () => ({
    data: {
      users: [
        {
          id: 'u1',
          name: 'Alice Admin',
          username: 'alice',
          email: 'alice@x.io',
          avatar: '',
          role: 'ADMIN',
          provider: 'local',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'u2',
          name: 'Bob User',
          username: 'bob',
          email: 'bob@x.io',
          avatar: '',
          role: 'USER',
          provider: 'local',
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ],
      total: 2,
      limit: 20,
      offset: 0,
    },
    isLoading: false,
    isError: false,
  }),
  useAdminUserSearchQuery: () => ({
    data: { users: [], total: 0, capped: false },
    isLoading: false,
    isError: false,
  }),
  useListRoles: () => ({
    data: { roles: [{ name: 'ADMIN' }, { name: 'USER' }, { name: 'EDITOR' }] },
  }),
  useDeleteAdminUserMutation: () => ({ mutate: mockDeleteMutate, isLoading: false }),
  useSetAdminUserRoleMutation: () => ({ mutate: mockSetRoleMutate, isLoading: false }),
  useAdminModelCatalogQuery: (params?: { principalType?: string }) => ({
    data: {
      principalType: params?.principalType ?? 'role',
      principalId: params?.principalType === 'user' ? 'u2' : '__base__',
      models: {
        'opencode-go': {
          served: ['deepseek-v4.1-flash', 'deepseek-v4.1-pro'],
          configured: ['deepseek-v4.1-flash'],
        },
      },
    },
    isLoading: false,
    isError: false,
  }),
  useAdminResolvedConfigQuery: () => ({
    data: {
      resolved: {
        endpoints: {
          custom: [
            {
              name: 'opencode-go',
              models: { default: ['deepseek-v4.1-flash'], fetch: true },
            },
          ],
        },
      },
    },
    isLoading: false,
    isError: false,
  }),
  useAdminUserConfigQuery: () => ({
    data: { config: null },
    isLoading: false,
    isError: false,
  }),
  useUpdateAdminUserModelsMutation: () => ({
    mutate: mockUpdateUserModelsMutate,
    isLoading: false,
  }),
}));

jest.mock('~/data-provider/Skills', () => ({
  useSkillsInfiniteQuery: () => ({
    data: {
      pages: [
        {
          skills: [
            {
              _id: 's1',
              name: 'pub-skill',
              displayTitle: 'Public Skill',
              description: 'A public skill',
              author: 'u2',
              authorName: 'Bob User',
              version: 3,
              source: 'inline',
              fileCount: 0,
              alwaysApply: false,
              isPublic: true,
              createdAt: '',
              updatedAt: '',
            },
            {
              _id: 's2',
              name: 'priv-skill',
              displayTitle: 'Private Skill',
              description: 'A private skill',
              author: 'u2',
              authorName: 'Bob User',
              version: 1,
              source: 'inline',
              fileCount: 0,
              alwaysApply: false,
              isPublic: false,
              createdAt: '',
              updatedAt: '',
            },
          ],
          has_more: false,
          after: null,
        },
      ],
    },
    isLoading: false,
    isError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    fetchNextPage: jest.fn(),
  }),
  useUpdateSkillMutation: () => ({ mutate: mockUpdateSkillMutate, isLoading: false }),
}));

jest.mock('~/components/Sharing', () => ({
  GenericGrantAccessDialog: () => <button type="button" data-testid="share-skill" />,
}));

jest.mock('~/components/Skills/dialogs/DeleteSkill', () => ({
  __esModule: true,
  default: () => null,
}));

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AdminPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUser = { id: 'u1', role: 'ADMIN' };
  });

  it('denies access to non-admin users', () => {
    mockUser = { id: 'u2', role: 'USER' };
    renderPage();
    expect(screen.getByText('com_admin_access_denied')).toBeInTheDocument();
    expect(screen.queryByText('Bob User')).not.toBeInTheDocument();
  });

  it('lists users, protects the current account, and changes roles', () => {
    renderPage();

    expect(screen.getByText('Bob User')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /com_ui_delete alice@x\.io/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /com_ui_delete bob@x\.io/ })).toBeInTheDocument();

    const select = screen.getByLabelText(/com_admin_role · bob@x\.io/);
    expect(select).toHaveValue('USER');
    fireEvent.change(select, { target: { value: 'EDITOR' } });
    expect(mockSetRoleMutate).toHaveBeenCalledWith({
      userId: 'u2',
      currentRole: 'USER',
      role: 'EDITOR',
    });
  });

  it('confirms before deleting a user', () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: /com_ui_delete bob@x\.io/ }));
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_delete' }));

    expect(mockDeleteMutate).toHaveBeenCalled();
    expect(mockDeleteMutate.mock.calls[0][0]).toBe('u2');
  });

  it('edits one user model access without affecting others', () => {
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: /com_admin_manage_models bob@x\.io/ }));
    expect(screen.getByText('deepseek-v4.1-flash')).toBeInTheDocument();
    expect(screen.getByText('deepseek-v4.1-pro')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('deepseek-v4.1-pro'));
    fireEvent.click(screen.getByRole('button', { name: 'com_ui_save' }));

    expect(mockUpdateUserModelsMutate).toHaveBeenCalledWith({
      userId: 'u2',
      ops: [
        {
          op: 'upsertEntry',
          fieldPath: 'endpoints.custom',
          entry: {
            name: 'opencode-go',
            models: { fetch: false, default: ['deepseek-v4.1-flash'] },
          },
        },
      ],
    });
  });

  it('filters global skills and toggles always-apply', async () => {
    renderPage();

    await userEvent.click(screen.getByRole('tab', { name: 'com_admin_global_skills' }));

    expect(screen.getByText('Public Skill')).toBeInTheDocument();
    expect(screen.queryByText('Private Skill')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: 'com_admin_global_only' }));
    expect(screen.getByText('Private Skill')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: /com_admin_always_apply pub-skill/ }));
    expect(mockUpdateSkillMutate).toHaveBeenCalledWith({
      id: 's1',
      expectedVersion: 3,
      payload: { alwaysApply: true },
    });
  });
});
