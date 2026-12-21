import { renderHook } from '@testing-library/react';
import type {
  TEndpointsConfig,
  TModelSpec,
  TModelsConfig,
  TStartupConfig,
} from 'librechat-data-provider';
import useSingleModelAccess, { countAccessibleModels } from '../useSingleModelAccess';

let mockStartupConfig: TStartupConfig | undefined;
let mockEndpointsConfig: TEndpointsConfig | undefined;
let mockModelSpecs: TModelSpec[] = [];
let mockModels: TModelsConfig = {};
let mockEndpointQueries: Record<string, { isSuccess: boolean } | undefined> = {};

jest.mock('~/data-provider', () => ({
  useGetStartupConfig: () => ({ data: mockStartupConfig }),
  useGetEndpointsQuery: () => ({ data: mockEndpointsConfig }),
  useModelCatalog: () => ({ data: mockModels, endpointQueries: mockEndpointQueries }),
}));

jest.mock('~/hooks/Agents/specs', () => ({
  __esModule: true,
  default: () => mockModelSpecs,
}));

const startup = (overrides: Partial<TStartupConfig> = {}): TStartupConfig =>
  ({
    interface: { modelSelect: true },
    ...overrides,
  }) as unknown as TStartupConfig;

const spec = (name: string): TModelSpec =>
  ({
    name,
    label: name,
    preset: { endpoint: 'openAI', model: 'gpt-5' },
  }) as TModelSpec;

const endpoints = (names: string[]): TEndpointsConfig =>
  Object.fromEntries(names.map((name, order) => [name, { order }])) as TEndpointsConfig;

const okQueries = (names: string[]) =>
  Object.fromEntries(names.map((name) => [name, { isSuccess: true }]));

describe('countAccessibleModels', () => {
  it('counts the models of each visible endpoint', () => {
    expect(
      countAccessibleModels({
        startupConfig: startup(),
        endpointsConfig: endpoints(['openAI', 'anthropic']),
        modelSpecs: [],
        models: { openAI: ['gpt-5', 'gpt-5-mini'], anthropic: ['claude'] },
        endpointQueries: okQueries(['openAI', 'anthropic']),
      }),
    ).toBe(3);
  });

  it('returns null while a catalog is pending or failed', () => {
    const input = {
      startupConfig: startup(),
      endpointsConfig: endpoints(['openAI']),
      modelSpecs: [],
      models: {},
    };

    expect(countAccessibleModels({ ...input, endpointQueries: {} })).toBeNull();
    expect(
      countAccessibleModels({
        ...input,
        endpointQueries: { openAI: { isSuccess: false } },
      }),
    ).toBeNull();
  });

  it('counts only specs when model specs are enforced', () => {
    expect(
      countAccessibleModels({
        startupConfig: startup({
          modelSpecs: { enforce: true, prioritize: true, list: [spec('only')] },
        }),
        endpointsConfig: endpoints(['openAI']),
        modelSpecs: [spec('only')],
        models: { openAI: ['gpt-5', 'gpt-5-mini'] },
        endpointQueries: okQueries(['openAI']),
      }),
    ).toBe(1);
  });

  it('ignores endpoints when the model selector is off', () => {
    expect(
      countAccessibleModels({
        startupConfig: startup({
          interface: { modelSelect: false } as TStartupConfig['interface'],
        }),
        endpointsConfig: endpoints(['openAI']),
        modelSpecs: [spec('only')],
        models: { openAI: ['gpt-5', 'gpt-5-mini'] },
        endpointQueries: okQueries(['openAI']),
      }),
    ).toBe(1);
  });

  it('ignores endpoints the model specs do not add', () => {
    expect(
      countAccessibleModels({
        startupConfig: startup({
          modelSpecs: {
            enforce: false,
            prioritize: true,
            list: [],
            addedEndpoints: ['anthropic'],
          },
        }),
        endpointsConfig: endpoints(['openAI', 'anthropic']),
        modelSpecs: [],
        models: { openAI: ['gpt-5', 'gpt-5-mini'], anthropic: ['claude'] },
        endpointQueries: okQueries(['openAI', 'anthropic']),
      }),
    ).toBe(1);
  });
});

describe('useSingleModelAccess', () => {
  beforeEach(() => {
    mockStartupConfig = startup();
    mockEndpointsConfig = endpoints(['openAI']);
    mockModelSpecs = [];
    mockModels = { openAI: ['gpt-5'] };
    mockEndpointQueries = okQueries(['openAI']);
  });

  it('is true when exactly one model is accessible', () => {
    expect(renderHook(() => useSingleModelAccess()).result.current).toBe(true);
  });

  it('is false once another model is accessible', () => {
    mockModels = { openAI: ['gpt-5', 'gpt-5-mini'] };

    expect(renderHook(() => useSingleModelAccess()).result.current).toBe(false);
  });

  it('is false while the model catalog is unresolved', () => {
    mockEndpointQueries = {};

    expect(renderHook(() => useSingleModelAccess()).result.current).toBe(false);
  });
});
