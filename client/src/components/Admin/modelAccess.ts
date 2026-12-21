import { normalizeEndpointName } from 'librechat-data-provider';
import type {
  AdminConfigCatalogResponse,
  AdminConfigChangeOp,
  AdminConfigDocument,
  AdminResolvedConfig,
  AdminResolvedConfigResponse,
  AdminResolvedCustomEndpoint,
  AdminResolvedModelSpec,
} from 'librechat-data-provider';

/** An endpoint's model choices, as the model-access dialog lists them. */
export type AdminModelGroup = {
  endpoint: string;
  custom: boolean;
  models: string[];
  customName?: string;
  customModels?: AdminResolvedCustomEndpoint['models'];
};

/**
 * Built-in endpoints whose `endpoints.<name>.models` list is read per request, so a
 * user profile can replace it with the selected subset.
 */
const RESTRICTABLE_BUILTIN_ENDPOINTS = new Set(['openAI', 'google', 'anthropic', 'bedrock']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function uniqueNames(names: unknown): string[] {
  if (!Array.isArray(names)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    if (typeof name === 'string' && name && !seen.has(name)) {
      seen.add(name);
      result.push(name);
    }
  }
  return result;
}

function modelItemName(item: unknown): string | undefined {
  if (typeof item === 'string') {
    return item || undefined;
  }
  if (isRecord(item) && typeof item.name === 'string' && item.name) {
    return item.name;
  }
  return undefined;
}

/**
 * Chooses the matching base model item for each selected model, preserving per-model
 * metadata (vision, descriptions) where the base config declared it.
 */
function selectModelItems(baseItems: unknown, selected: readonly string[]): unknown[] {
  const byName = new Map<string, unknown>();
  if (Array.isArray(baseItems)) {
    for (const item of baseItems) {
      const name = modelItemName(item);
      if (name && !byName.has(name)) {
        byName.set(name, item);
      }
    }
  }
  return selected.map((name) => byName.get(name) ?? name);
}

function baseCustomEndpoints(resolved?: AdminResolvedConfig): AdminResolvedCustomEndpoint[] {
  const custom = resolved?.endpoints?.custom;
  return Array.isArray(custom) ? custom : [];
}

function findBaseCustomEntry(
  resolved: AdminResolvedConfig | undefined,
  endpoint: string,
): AdminResolvedCustomEndpoint | undefined {
  const target = normalizeEndpointName(endpoint);
  let match: AdminResolvedCustomEndpoint | undefined;
  for (const entry of baseCustomEndpoints(resolved)) {
    if (typeof entry?.name === 'string' && normalizeEndpointName(entry.name) === target) {
      match = entry;
    }
  }
  return match;
}

/**
 * The editable endpoints and their served models for the dialog: built-in endpoints that
 * accept a per-profile model list, and custom endpoints merged by name.
 */
export function buildAdminModelGroups(
  catalog?: AdminConfigCatalogResponse | null,
  resolvedResponse?: AdminResolvedConfigResponse | null,
): AdminModelGroup[] {
  const models = catalog?.models;
  if (!models) {
    return [];
  }
  const resolved = resolvedResponse?.resolved;
  const groups: AdminModelGroup[] = [];
  for (const [endpoint, entry] of Object.entries(models)) {
    const served = uniqueNames(entry?.served);
    if (served.length === 0) {
      continue;
    }
    if (RESTRICTABLE_BUILTIN_ENDPOINTS.has(endpoint)) {
      groups.push({ endpoint, custom: false, models: served });
      continue;
    }
    const custom = findBaseCustomEntry(resolved, endpoint);
    if (custom && typeof custom.name === 'string') {
      groups.push({
        endpoint,
        custom: true,
        models: served,
        customName: custom.name,
        customModels: custom.models,
      });
    }
  }
  return groups;
}

/** The models a user is currently served, per endpoint, expressed as a selection. */
export function getAdminModelSelection(
  groups: readonly AdminModelGroup[],
  userCatalog?: AdminConfigCatalogResponse | null,
): Record<string, string[]> {
  const selection: Record<string, string[]> = {};
  for (const group of groups) {
    const served = new Set(uniqueNames(userCatalog?.models?.[group.endpoint]?.served));
    selection[group.endpoint] = group.models.filter((model) => served.has(model));
  }
  return selection;
}

function customEntryPath(customName: string): string {
  return `endpoints.custom[${JSON.stringify(customName)}]`;
}

function getProfileCustomEntry(
  profile: AdminConfigDocument | null | undefined,
  customName: string,
): AdminResolvedCustomEndpoint | undefined {
  const custom = profile?.overrides?.endpoints?.custom;
  if (!Array.isArray(custom)) {
    return undefined;
  }
  const target = normalizeEndpointName(customName);
  return custom.find(
    (entry) => typeof entry?.name === 'string' && normalizeEndpointName(entry.name) === target,
  );
}

function withoutCustomSecrets(entry: AdminResolvedCustomEndpoint): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...entry };
  delete rest.apiKey;
  delete rest.apiKeyPreview;
  return rest;
}

function hasCustomEntryTombstone(
  tombstones: readonly string[] | undefined,
  customName: string,
): boolean {
  if (!Array.isArray(tombstones)) {
    return false;
  }
  const entryPath = customEntryPath(customName);
  return tombstones.some((path) => path === entryPath || path === 'endpoints.custom');
}

function getProfileEndpointModels(
  profile: AdminConfigDocument | null | undefined,
  endpoint: string,
): unknown {
  const endpoints = profile?.overrides?.endpoints;
  if (!isRecord(endpoints)) {
    return undefined;
  }
  const entry = endpoints[endpoint];
  return isRecord(entry) ? entry.models : undefined;
}

function getBaseBuiltInModels(
  resolved: AdminResolvedConfig | undefined,
  endpoint: string,
): unknown {
  const endpoints = resolved?.endpoints;
  if (!isRecord(endpoints)) {
    return undefined;
  }
  const entry = endpoints[endpoint];
  return isRecord(entry) ? entry.models : undefined;
}

function findGroupEndpoint(
  groups: readonly AdminModelGroup[],
  endpoint: string,
): string | undefined {
  if (groups.some((group) => group.endpoint === endpoint)) {
    return endpoint;
  }
  const normalized = normalizeEndpointName(endpoint);
  return groups.find((group) => normalizeEndpointName(group.endpoint) === normalized)?.endpoint;
}

function allowsModelSpec(
  spec: AdminResolvedModelSpec,
  selection: Record<string, readonly string[]>,
  groups: readonly AdminModelGroup[],
): boolean {
  const endpoint = spec?.preset?.endpoint;
  const model = spec?.preset?.model;
  if (typeof endpoint !== 'string' || !endpoint) {
    return true;
  }
  const groupEndpoint = findGroupEndpoint(groups, endpoint);
  if (groupEndpoint == null) {
    /** Endpoints this editor does not restrict (e.g. agents) keep their specs. */
    return true;
  }
  const allowed = selection[groupEndpoint] ?? [];
  if (typeof model === 'string' && model) {
    return allowed.includes(model);
  }
  return allowed.length > 0;
}

/**
 * Turns the dialog's selection into atomic user-profile config changes.
 *
 * A full selection removes the user's own restriction so the profile inherits Base again;
 * a partial selection writes the exact model list (turning off custom endpoint fetch so the
 * static list is served). Model specs tied to a removed model are filtered out as well.
 */
export function buildUserModelAccessChanges(params: {
  groups: readonly AdminModelGroup[];
  selection: Record<string, readonly string[]>;
  baseResolved?: AdminResolvedConfig;
  profile?: AdminConfigDocument | null;
}): AdminConfigChangeOp[] {
  const { groups, selection, baseResolved, profile } = params;
  const ops: AdminConfigChangeOp[] = [];

  for (const group of groups) {
    const selected = group.models.filter((model) => selection[group.endpoint]?.includes(model));
    const selectedAll = selected.length === group.models.length;

    if (group.custom) {
      const customName = group.customName ?? group.endpoint;
      const entryPath = customEntryPath(customName);
      if (selectedAll) {
        if (hasCustomEntryTombstone(profile?.tombstones, customName)) {
          ops.push({ op: 'unset', fieldPath: entryPath });
          continue;
        }
        const ownEntry = getProfileCustomEntry(profile, customName);
        if (ownEntry?.models !== undefined) {
          ops.push({ op: 'unset', fieldPath: `${entryPath}.models` });
        }
        continue;
      }
      if (selected.length === 0) {
        ops.push({ op: 'tombstone', fieldPath: entryPath });
        continue;
      }
      const ownEntry = getProfileCustomEntry(profile, customName);
      const nextEntry: Record<string, unknown> = {
        ...(ownEntry ? withoutCustomSecrets(ownEntry) : {}),
        name: customName,
        models: {
          ...(group.customModels ?? {}),
          fetch: false,
          default: selectModelItems(group.customModels?.default, selected),
        },
      };
      ops.push({ op: 'upsertEntry', fieldPath: 'endpoints.custom', entry: nextEntry });
      continue;
    }

    if (selectedAll) {
      if (getProfileEndpointModels(profile, group.endpoint) !== undefined) {
        ops.push({ op: 'unset', fieldPath: `endpoints.${group.endpoint}.models` });
      }
      continue;
    }
    ops.push({
      op: 'set',
      fieldPath: `endpoints.${group.endpoint}.models`,
      value: selectModelItems(getBaseBuiltInModels(baseResolved, group.endpoint), selected),
    });
  }

  const baseSpecs = baseResolved?.modelSpecs?.list;
  if (Array.isArray(baseSpecs) && baseSpecs.length > 0) {
    const allowedSpecs = baseSpecs.filter((spec) => allowsModelSpec(spec, selection, groups));
    if (allowedSpecs.length === baseSpecs.length) {
      if (profile?.overrides?.modelSpecs?.list !== undefined) {
        ops.push({ op: 'unset', fieldPath: 'modelSpecs.list' });
      }
    } else {
      ops.push({ op: 'set', fieldPath: 'modelSpecs.list', value: allowedSpecs });
    }
  }

  return ops;
}
