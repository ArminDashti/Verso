import { useMemo } from 'react';
import { getConfigDefaults, isAgentsEndpoint } from 'librechat-data-provider';
import type {
  TEndpointsConfig,
  TModelSpec,
  TModelsConfig,
  TStartupConfig,
} from 'librechat-data-provider';
import { useGetEndpointsQuery, useGetStartupConfig, useModelCatalog } from '~/data-provider';
import useModelSpecs from '~/hooks/Agents/specs';
import { mapEndpoints } from '~/utils';

const defaultInterface = getConfigDefaults().interface;

type EndpointQueryState = Record<string, { isSuccess: boolean } | undefined>;

export interface AccessibleModelCountInput {
  startupConfig?: TStartupConfig;
  endpointsConfig?: TEndpointsConfig;
  modelSpecs: TModelSpec[];
  models: TModelsConfig;
  endpointQueries: EndpointQueryState;
}

/**
 * The number of models the user can select, or `null` while the catalogs needed to
 * answer that are incomplete. A failed endpoint catalog also returns `null`, so an
 * outage does not make a multi-model deployment look single-model.
 */
export function countAccessibleModels({
  startupConfig,
  endpointsConfig,
  modelSpecs,
  models,
  endpointQueries,
}: AccessibleModelCountInput): number | null {
  if (startupConfig == null || endpointsConfig == null) {
    return null;
  }

  let count = modelSpecs.length;
  const interfaceConfig = startupConfig.interface ?? defaultInterface;
  const enforced = startupConfig.modelSpecs?.enforce === true && modelSpecs.length > 0;
  if (enforced || interfaceConfig.modelSelect === false) {
    return count;
  }

  const included = new Set(startupConfig.modelSpecs?.addedEndpoints ?? []);
  const endpoints = mapEndpoints(endpointsConfig).filter(
    (endpoint) => !isAgentsEndpoint(endpoint) && (included.size === 0 || included.has(endpoint)),
  );

  for (const endpoint of endpoints) {
    const query = endpointQueries[endpoint];
    if (query?.isSuccess !== true) {
      return null;
    }
    count += models[endpoint]?.length ?? 0;
  }

  return count;
}

/** Whether the user has access to exactly one model across specs and endpoints. */
export default function useSingleModelAccess(): boolean {
  const { data: startupConfig } = useGetStartupConfig();
  const { data: endpointsConfig } = useGetEndpointsQuery();
  const modelSpecs = useModelSpecs(startupConfig);
  const interfaceConfig = startupConfig?.interface ?? defaultInterface;
  const enforced = startupConfig?.modelSpecs?.enforce === true && modelSpecs.length > 0;
  const catalogEnabled =
    startupConfig != null &&
    endpointsConfig != null &&
    modelSpecs.length <= 1 &&
    !enforced &&
    interfaceConfig.modelSelect !== false;
  const { data: models, endpointQueries } = useModelCatalog(
    { enabled: catalogEnabled },
    { eager: true },
  );

  return useMemo(
    () =>
      countAccessibleModels({
        startupConfig,
        endpointsConfig,
        modelSpecs,
        models: models ?? {},
        endpointQueries,
      }) === 1,
    [startupConfig, endpointsConfig, modelSpecs, models, endpointQueries],
  );
}
