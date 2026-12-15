import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Label, Button } from '@librechat/client';
import { SystemRoles } from 'librechat-data-provider';
import { useGetStartupConfig } from '~/data-provider';
import { useAuthContext, useLocalize } from '~/hooks';

export default function AdminPanel() {
  const localize = useLocalize();
  const { user } = useAuthContext();
  const { data: startupConfig } = useGetStartupConfig();
  const adminPanelURL = startupConfig?.adminPanelURL ?? '';
  const isAdmin = user?.role === SystemRoles.ADMIN;

  if (!adminPanelURL && !isAdmin) {
    return null;
  }

  return (
    <div className="flex items-center justify-between">
      <Label variant="row" id="admin-panel-label">
        {localize('com_ui_admin_panel')}
      </Label>
      <div className="flex items-center gap-2">
        {isAdmin && (
          <Button asChild variant="outline" aria-labelledby="admin-panel-label">
            <Link to="/admin">
              {localize('com_ui_open_var', { 0: localize('com_admin_title') })}
            </Link>
          </Button>
        )}
        {adminPanelURL && (
          <Button asChild variant="outline" aria-labelledby="admin-panel-label">
            <a href={adminPanelURL} target="_blank" rel="noopener noreferrer">
              {localize('com_ui_open_var', { 0: localize('com_ui_admin_panel') })}
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}
