import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Globe, Pencil, Pin, Plus, Trash2 } from 'lucide-react';
import { QueryKeys, ResourceType } from 'librechat-data-provider';
import {
  AnimatedSearchInput,
  Button,
  Label,
  Spinner,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TooltipAnchor,
  useToastContext,
} from '@librechat/client';
import type { TSkillSummary } from 'librechat-data-provider';
import { useSkillsInfiniteQuery, useUpdateSkillMutation } from '~/data-provider/Skills';
import DeleteSkill from '~/components/Skills/dialogs/DeleteSkill';
import { GenericGrantAccessDialog } from '~/components/Sharing';
import { useLocalize } from '~/hooks';

function SkillRow({ skill }: { skill: TSkillSummary }) {
  const localize = useLocalize();
  const queryClient = useQueryClient();
  const { showToast } = useToastContext();
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deleteRef = useRef<HTMLButtonElement>(null);

  const updateSkill = useUpdateSkillMutation({
    onSuccess: () => {
      showToast({ status: 'success', message: localize('com_ui_saved') });
    },
    onError: () => {
      showToast({ status: 'error', message: localize('com_admin_skill_update_error') });
      void queryClient.invalidateQueries([QueryKeys.skills]);
    },
  });

  const editable = skill.source === 'inline';

  return (
    <TableRow>
      <TableCell>
        <div className="min-w-0">
          <p className="text-text-primary truncate text-sm font-medium">
            {skill.displayTitle || skill.name}
          </p>
          <p className="text-text-secondary truncate text-xs">{skill.name}</p>
          <p className="text-text-secondary mt-0.5 line-clamp-2 text-xs">{skill.description}</p>
        </div>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <span className="text-text-secondary">{skill.authorName}</span>
      </TableCell>
      <TableCell>
        {skill.isPublic ? (
          <span className="bg-surface-secondary text-text-primary inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium">
            <Globe className="size-3" aria-hidden="true" />
            {localize('com_admin_public')}
          </span>
        ) : (
          <span className="text-text-secondary text-xs">{localize('com_admin_private')}</span>
        )}
      </TableCell>
      <TableCell>
        <div className="flex items-center gap-2">
          <Switch
            checked={skill.alwaysApply === true}
            disabled={!editable || updateSkill.isLoading}
            onCheckedChange={(checked) =>
              updateSkill.mutate({
                id: skill._id,
                expectedVersion: skill.version,
                payload: { alwaysApply: checked },
              })
            }
            aria-label={`${localize('com_admin_always_apply')} ${skill.name}`}
          />
          {skill.alwaysApply === true && (
            <Pin className="text-text-secondary size-3.5" aria-hidden="true" />
          )}
        </div>
      </TableCell>
      <TableCell>
        <div className="flex items-center justify-end gap-1">
          <GenericGrantAccessDialog
            compact
            canSharePublic
            resourceDbId={skill._id}
            resourceName={skill.name}
            resourceType={ResourceType.SKILL}
            open={sharing}
            onOpenChange={(open) => {
              setSharing(open);
              if (!open) {
                void queryClient.invalidateQueries([QueryKeys.skills]);
              }
            }}
          />
          <TooltipAnchor
            description={localize('com_ui_edit')}
            render={
              <Button asChild variant="ghost" size="icon-button-sm">
                <Link to={`/skills/${skill._id}/edit`} aria-label={localize('com_ui_edit')}>
                  <Pencil className="size-4" aria-hidden="true" />
                </Link>
              </Button>
            }
          />
          {editable && (
            <>
              <TooltipAnchor
                description={localize('com_ui_delete')}
                render={
                  <Button
                    ref={deleteRef}
                    type="button"
                    variant="ghost"
                    size="icon-button-sm"
                    aria-label={localize('com_ui_delete')}
                    onClick={() => setDeleting(true)}
                  >
                    <Trash2 className="text-text-destructive size-4" aria-hidden="true" />
                  </Button>
                }
              />
              <DeleteSkill
                open={deleting}
                onOpenChange={setDeleting}
                triggerRef={deleteRef}
                skillId={skill._id}
                skillName={skill.name}
              />
            </>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

export default function GlobalSkills() {
  const localize = useLocalize();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [globalOnly, setGlobalOnly] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const query = useSkillsInfiniteQuery({ search: search || undefined, limit: 20 });

  const skills = useMemo(
    () => query.data?.pages.flatMap((page) => page.skills) ?? [],
    [query.data],
  );
  const visible = useMemo(
    () => (globalOnly ? skills.filter((skill) => skill.isPublic === true) : skills),
    [globalOnly, skills],
  );

  return (
    <div>
      <p className="text-text-secondary max-w-2xl text-sm">
        {localize('com_admin_skills_description')}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-4">
        <div className="w-full max-w-md">
          <AnimatedSearchInput
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder={localize('com_admin_search_skills')}
            isSearching={search.length > 0}
          />
        </div>
        <div className="flex items-center gap-2">
          <Switch
            id="global-only"
            checked={globalOnly}
            onCheckedChange={setGlobalOnly}
            aria-label={localize('com_admin_global_only')}
          />
          <Label htmlFor="global-only" className="cursor-pointer text-sm">
            {localize('com_admin_global_only')}
          </Label>
        </div>
        <Button asChild variant="outline" size="sm" className="ml-auto">
          <Link to="/skills/new">
            <Plus className="size-4" aria-hidden="true" />
            {localize('com_admin_new_skill')}
          </Link>
        </Button>
      </div>

      {query.isLoading && (
        <p role="status" className="text-text-secondary mt-8 flex items-center gap-2 text-sm">
          <Spinner className="size-4" />
          {localize('com_ui_loading')}
        </p>
      )}
      {!query.isLoading && query.isError && (
        <p role="alert" className="text-text-destructive mt-8 text-sm">
          {localize('com_admin_skill_update_error')}
        </p>
      )}
      {!query.isLoading && !query.isError && visible.length === 0 && (
        <p className="text-text-secondary mt-8 text-sm">{localize('com_admin_no_skills')}</p>
      )}
      {!query.isLoading && !query.isError && visible.length > 0 && (
        <>
          <Table className="mt-4">
            <TableHeader>
              <TableRow>
                <TableHead>{localize('com_admin_global_skills')}</TableHead>
                <TableHead className="hidden md:table-cell">
                  {localize('com_ui_skill_detail_author')}
                </TableHead>
                <TableHead>{localize('com_admin_public')}</TableHead>
                <TableHead>{localize('com_admin_always_apply')}</TableHead>
                <TableHead>
                  <span className="sr-only">{localize('com_files_actions')}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((skill) => (
                <SkillRow key={skill._id} skill={skill} />
              ))}
            </TableBody>
          </Table>

          {query.hasNextPage && (
            <div className="mt-4 flex justify-center">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage && <Spinner className="size-4" />}
                {localize('com_admin_load_more')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
