import { ShieldAlert } from 'lucide-react';
import { SystemRoles } from 'librechat-data-provider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@librechat/client';
import { useAuthContext, useLocalize } from '~/hooks';
import GlobalSkills from './GlobalSkills';
import Users from './Users';

/**
 * The in-app admin panel: user management and the skills shared with everyone
 * ("global" skills). The client gate is a shortcut only — every endpoint
 * behind it re-checks the caller's `access:admin` / `manage:*` capabilities.
 */
export default function AdminPage() {
  const localize = useLocalize();
  const { user } = useAuthContext();

  if (!user) {
    return (
      <div className="flex h-full items-center justify-center">
        <p role="status" className="text-text-secondary text-sm">
          {localize('com_ui_loading')}
        </p>
      </div>
    );
  }

  if (user.role !== SystemRoles.ADMIN) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="flex max-w-md flex-col items-center gap-3 text-center">
          <ShieldAlert className="text-text-destructive size-8" aria-hidden="true" />
          <p className="text-text-primary text-sm">{localize('com_admin_access_denied')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
        <h1 className="text-text-primary text-xl font-semibold">{localize('com_admin_title')}</h1>
        <Tabs defaultValue="users" className="mt-4">
          <TabsList aria-label={localize('com_admin_title')}>
            <TabsTrigger value="users">{localize('com_admin_users')}</TabsTrigger>
            <TabsTrigger value="skills">{localize('com_admin_global_skills')}</TabsTrigger>
          </TabsList>
          <TabsContent value="users" flush className="mt-4">
            <Users />
          </TabsContent>
          <TabsContent value="skills" flush className="mt-4">
            <GlobalSkills />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
