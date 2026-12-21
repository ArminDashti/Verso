import type {
  AdminConfigCatalogResponse,
  AdminConfigDocument,
  AdminResolvedConfigResponse,
} from 'librechat-data-provider';
import {
  buildAdminModelGroups,
  buildUserModelAccessChanges,
  getAdminModelSelection,
} from '../modelAccess';

const catalog: AdminConfigCatalogResponse = {
  principalType: 'role',
  principalId: '__base__',
  models: {
    openAI: { served: ['gpt-a', 'gpt-b'] },
    azureOpenAI: { served: ['azure-a'] },
    'opencode-go': {
      served: ['deepseek-v4.1-flash', 'deepseek-v4.1-pro'],
      configured: ['deepseek-v4.1-flash'],
    },
  },
};

const resolved: AdminResolvedConfigResponse = {
  resolved: {
    endpoints: {
      openAI: {
        models: [{ name: 'gpt-a', vision: true }, 'gpt-b'],
      },
      custom: [
        {
          name: 'opencode-go',
          baseURL: 'https://opencode.example/v1',
          apiKey: 'secret',
          models: {
            default: ['deepseek-v4.1-flash'],
            fetch: true,
            fetchTimeoutMs: 5000,
          },
        },
      ],
    },
    modelSpecs: {
      list: [
        {
          name: 'flash',
          label: 'Flash',
          preset: { endpoint: 'opencode-go', model: 'deepseek-v4.1-flash' },
        },
        {
          name: 'pro',
          label: 'Pro',
          preset: { endpoint: 'opencode-go', model: 'deepseek-v4.1-pro' },
        },
        {
          name: 'gpt-b',
          label: 'GPT B',
          preset: { endpoint: 'openAI', model: 'gpt-b' },
        },
      ],
    },
  },
};

describe('buildAdminModelGroups', () => {
  it('keeps restrictable built-ins and configured custom endpoints only', () => {
    const groups = buildAdminModelGroups(catalog, resolved);
    expect(groups).toEqual([
      { endpoint: 'openAI', custom: false, models: ['gpt-a', 'gpt-b'] },
      {
        endpoint: 'opencode-go',
        custom: true,
        models: ['deepseek-v4.1-flash', 'deepseek-v4.1-pro'],
        customName: 'opencode-go',
        customModels: {
          default: ['deepseek-v4.1-flash'],
          fetch: true,
          fetchTimeoutMs: 5000,
        },
      },
    ]);
  });
});

describe('getAdminModelSelection', () => {
  it('reflects the models the user is currently served', () => {
    const groups = buildAdminModelGroups(catalog, resolved);
    const userCatalog: AdminConfigCatalogResponse = {
      principalType: 'user',
      principalId: 'u1',
      models: {
        openAI: { served: ['gpt-b'] },
        'opencode-go': { served: ['deepseek-v4.1-flash'] },
      },
    };
    expect(getAdminModelSelection(groups, userCatalog)).toEqual({
      openAI: ['gpt-b'],
      'opencode-go': ['deepseek-v4.1-flash'],
    });
  });
});

describe('buildUserModelAccessChanges', () => {
  const groups = buildAdminModelGroups(catalog, resolved);

  it('writes nothing when every base model is selected and no profile exists', () => {
    expect(
      buildUserModelAccessChanges({
        groups,
        selection: {
          openAI: ['gpt-a', 'gpt-b'],
          'opencode-go': ['deepseek-v4.1-flash', 'deepseek-v4.1-pro'],
        },
        baseResolved: resolved.resolved,
        profile: null,
      }),
    ).toEqual([]);
  });

  it('restricts a fetched custom endpoint and filters model specs to the selection', () => {
    const ops = buildUserModelAccessChanges({
      groups,
      selection: {
        openAI: ['gpt-a', 'gpt-b'],
        'opencode-go': ['deepseek-v4.1-flash'],
      },
      baseResolved: resolved.resolved,
      profile: null,
    });

    expect(ops).toEqual([
      {
        op: 'upsertEntry',
        fieldPath: 'endpoints.custom',
        entry: {
          name: 'opencode-go',
          models: {
            fetch: false,
            fetchTimeoutMs: 5000,
            default: ['deepseek-v4.1-flash'],
          },
        },
      },
      {
        op: 'set',
        fieldPath: 'modelSpecs.list',
        value: [
          {
            name: 'flash',
            label: 'Flash',
            preset: { endpoint: 'opencode-go', model: 'deepseek-v4.1-flash' },
          },
          {
            name: 'gpt-b',
            label: 'GPT B',
            preset: { endpoint: 'openAI', model: 'gpt-b' },
          },
        ],
      },
    ]);
  });

  it('removes a custom endpoint for an empty selection and hides its specs', () => {
    const ops = buildUserModelAccessChanges({
      groups,
      selection: {
        openAI: ['gpt-a', 'gpt-b'],
        'opencode-go': [],
      },
      baseResolved: resolved.resolved,
      profile: null,
    });

    expect(ops).toEqual([
      { op: 'tombstone', fieldPath: 'endpoints.custom["opencode-go"]' },
      {
        op: 'set',
        fieldPath: 'modelSpecs.list',
        value: [
          {
            name: 'gpt-b',
            label: 'GPT B',
            preset: { endpoint: 'openAI', model: 'gpt-b' },
          },
        ],
      },
    ]);
  });

  it('narrows a built-in model list while preserving per-model metadata', () => {
    const ops = buildUserModelAccessChanges({
      groups,
      selection: {
        openAI: ['gpt-a'],
        'opencode-go': ['deepseek-v4.1-flash', 'deepseek-v4.1-pro'],
      },
      baseResolved: resolved.resolved,
      profile: null,
    });

    expect(ops).toEqual([
      {
        op: 'set',
        fieldPath: 'endpoints.openAI.models',
        value: [{ name: 'gpt-a', vision: true }],
      },
      {
        op: 'set',
        fieldPath: 'modelSpecs.list',
        value: [
          {
            name: 'flash',
            label: 'Flash',
            preset: { endpoint: 'opencode-go', model: 'deepseek-v4.1-flash' },
          },
          {
            name: 'pro',
            label: 'Pro',
            preset: { endpoint: 'opencode-go', model: 'deepseek-v4.1-pro' },
          },
        ],
      },
    ]);
  });

  it('restores inherited access for a previously restricted user', () => {
    const profile: AdminConfigDocument = {
      overrides: {
        endpoints: {
          custom: [
            {
              name: 'opencode-go',
              apiKeyPreview: '...1234',
              models: { default: ['deepseek-v4.1-flash'], fetch: false },
            },
          ],
          openAI: { models: ['gpt-a'] },
        },
        modelSpecs: { list: [] },
      },
    };

    expect(
      buildUserModelAccessChanges({
        groups,
        selection: {
          openAI: ['gpt-a', 'gpt-b'],
          'opencode-go': ['deepseek-v4.1-flash', 'deepseek-v4.1-pro'],
        },
        baseResolved: resolved.resolved,
        profile,
      }),
    ).toEqual([
      { op: 'unset', fieldPath: 'endpoints.openAI.models' },
      { op: 'unset', fieldPath: 'endpoints.custom["opencode-go"].models' },
      { op: 'unset', fieldPath: 'modelSpecs.list' },
    ]);
  });

  it('clears a whole custom endpoint tombstone when access is restored', () => {
    const profile: AdminConfigDocument = {
      overrides: {},
      tombstones: ['endpoints.custom["opencode-go"]'],
    };

    const ops = buildUserModelAccessChanges({
      groups,
      selection: {
        openAI: ['gpt-a', 'gpt-b'],
        'opencode-go': ['deepseek-v4.1-flash', 'deepseek-v4.1-pro'],
      },
      baseResolved: resolved.resolved,
      profile,
    });

    expect(ops).toEqual([{ op: 'unset', fieldPath: 'endpoints.custom["opencode-go"]' }]);
  });

  it('keeps custom fields the user profile already carries when restricting', () => {
    const profile: AdminConfigDocument = {
      overrides: {
        endpoints: {
          custom: [
            {
              name: 'opencode-go',
              titleModel: 'deepseek-v4.1-flash',
              apiKey: 'v3:redacted',
              apiKeyPreview: '...1234',
            },
          ],
        },
      },
    };

    const ops = buildUserModelAccessChanges({
      groups,
      selection: {
        openAI: ['gpt-a', 'gpt-b'],
        'opencode-go': ['deepseek-v4.1-pro'],
      },
      baseResolved: resolved.resolved,
      profile,
    });

    expect(ops[0]).toEqual({
      op: 'upsertEntry',
      fieldPath: 'endpoints.custom',
      entry: {
        name: 'opencode-go',
        titleModel: 'deepseek-v4.1-flash',
        models: {
          fetch: false,
          fetchTimeoutMs: 5000,
          default: ['deepseek-v4.1-pro'],
        },
      },
    });
  });
});
