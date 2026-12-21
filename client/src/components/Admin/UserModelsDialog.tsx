import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  Checkbox,
  Label,
  OGDialog,
  OGDialogTemplate,
  Spinner,
  useToastContext,
} from '@librechat/client';
import type { ReactNode, RefObject } from 'react';
import {
  useAdminModelCatalogQuery,
  useAdminResolvedConfigQuery,
  useAdminUserConfigQuery,
  useUpdateAdminUserModelsMutation,
} from '~/data-provider';
import {
  buildAdminModelGroups,
  buildUserModelAccessChanges,
  getAdminModelSelection,
} from './modelAccess';
import { useLocalize } from '~/hooks';

type ModelAccessUser = {
  id: string;
  name?: string;
  email: string;
};

type UserModelsDialogProps = {
  user: ModelAccessUser;
  triggerRef?: RefObject<HTMLElement | null>;
  onClose: () => void;
};

/**
 * Edits one user's model access: the checkboxes start from the models they are served now,
 * and saving writes a user config profile that narrows or restores their model list.
 */
export default function UserModelsDialog({ user, triggerRef, onClose }: UserModelsDialogProps) {
  const localize = useLocalize();
  const { showToast } = useToastContext();

  const baseCatalog = useAdminModelCatalogQuery();
  const baseResolved = useAdminResolvedConfigQuery('role', '__base__');
  const userCatalog = useAdminModelCatalogQuery({ principalType: 'user', principalId: user.id });
  const userConfig = useAdminUserConfigQuery(user.id);

  const [selection, setSelection] = useState<Record<string, string[]> | null>(null);

  const groups = useMemo(
    () => buildAdminModelGroups(baseCatalog.data, baseResolved.data),
    [baseCatalog.data, baseResolved.data],
  );

  const isLoading =
    baseCatalog.isLoading ||
    baseResolved.isLoading ||
    userCatalog.isLoading ||
    userConfig.isLoading;
  const isError =
    baseCatalog.isError || baseResolved.isError || userCatalog.isError || userConfig.isError;

  useEffect(() => {
    if (
      selection != null ||
      isError ||
      !baseCatalog.data ||
      !baseResolved.data ||
      !userCatalog.data ||
      !userConfig.data
    ) {
      return;
    }
    setSelection(getAdminModelSelection(groups, userCatalog.data));
  }, [
    selection,
    isError,
    baseCatalog.data,
    baseResolved.data,
    userCatalog.data,
    userConfig.data,
    groups,
  ]);

  const updateMutation = useUpdateAdminUserModelsMutation({
    onSuccess: () => {
      showToast({ status: 'success', message: localize('com_admin_models_saved') });
      onClose();
    },
    onError: () => {
      showToast({ status: 'error', message: localize('com_admin_models_save_error') });
    },
  });

  const displayName = user.name || user.email;

  const toggleModel = (endpoint: string, model: string, checked: boolean) => {
    setSelection((current) => {
      if (!current) {
        return current;
      }
      const selected = new Set(current[endpoint] ?? []);
      if (checked) {
        selected.add(model);
      } else {
        selected.delete(model);
      }
      return {
        ...current,
        [endpoint]:
          groups
            .find((group) => group.endpoint === endpoint)
            ?.models.filter((name) => selected.has(name)) ?? [],
      };
    });
  };

  const selectAll = () => {
    setSelection(Object.fromEntries(groups.map((group) => [group.endpoint, [...group.models]])));
  };

  const clearAll = () => {
    setSelection(Object.fromEntries(groups.map((group) => [group.endpoint, []])));
  };

  const handleSave = () => {
    if (updateMutation.isLoading || selection == null || !baseResolved.data) {
      return;
    }
    const ops = buildUserModelAccessChanges({
      groups,
      selection,
      baseResolved: baseResolved.data.resolved,
      profile: userConfig.data?.config ?? null,
    });
    if (ops.length === 0) {
      onClose();
      return;
    }
    updateMutation.mutate({ userId: user.id, ops });
  };

  const canSave = !isLoading && !isError && selection != null && !updateMutation.isLoading;

  let main: ReactNode;
  if (isLoading) {
    main = (
      <p role="status" className="text-text-secondary flex items-center gap-2 text-sm">
        <Spinner className="size-4" />
        {localize('com_ui_loading')}
      </p>
    );
  } else if (isError) {
    main = (
      <p role="alert" className="text-text-destructive text-sm">
        {localize('com_admin_models_load_error')}
      </p>
    );
  } else if (selection == null) {
    main = (
      <p role="status" className="text-text-secondary flex items-center gap-2 text-sm">
        <Spinner className="size-4" />
        {localize('com_ui_loading')}
      </p>
    );
  } else if (groups.length === 0) {
    main = (
      <p role="status" className="text-text-secondary text-sm">
        {localize('com_admin_models_empty')}
      </p>
    );
  } else {
    main = (
      <div className="space-y-3">
        <p className="text-text-secondary text-start text-sm">
          {localize('com_admin_models_description', { name: displayName })}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" onClick={selectAll}>
            {localize('com_admin_models_select_all')}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={clearAll}>
            {localize('com_admin_models_clear')}
          </Button>
        </div>
        <div className="border-border-light max-h-[55vh] space-y-4 overflow-y-auto rounded-lg border p-3">
          {groups.map((group, groupIndex) => (
            <fieldset key={group.endpoint} className="space-y-2">
              <legend className="text-text-secondary text-xs font-semibold tracking-wide uppercase">
                {group.endpoint}
              </legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {group.models.map((model, modelIndex) => {
                  const id = `admin-model-${user.id}-${groupIndex}-${modelIndex}`;
                  const labelId = `${id}-label`;
                  const checked = selection[group.endpoint]?.includes(model) ?? false;
                  return (
                    <div key={model} className="flex items-center gap-2">
                      <Checkbox
                        id={id}
                        aria-labelledby={labelId}
                        checked={checked}
                        onCheckedChange={(next) =>
                          toggleModel(group.endpoint, model, next === true)
                        }
                      />
                      <Label
                        id={labelId}
                        htmlFor={id}
                        className="cursor-pointer text-sm font-normal break-all"
                      >
                        {model}
                      </Label>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      </div>
    );
  }

  return (
    <OGDialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      triggerRef={triggerRef}
    >
      <OGDialogTemplate
        showCloseButton={false}
        title={localize('com_admin_models_for_user', { name: displayName })}
        className="max-w-[34rem]"
        main={main}
        selection={
          <Button type="button" onClick={handleSave} disabled={!canSave}>
            {updateMutation.isLoading ? <Spinner className="size-4" /> : localize('com_ui_save')}
          </Button>
        }
      />
    </OGDialog>
  );
}
