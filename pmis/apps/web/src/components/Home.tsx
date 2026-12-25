import { Navigate } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { homePath, useHomeScreen } from '@/lib/homePref';
import { allowedWorkspaces, defaultWorkspace, workspaceRoute } from '@/lib/workspace';

/** The page after sign-in and on "/": the screen the person chose (N-082), else My Work, or the Dashboard for someone whose only viewable module is the dashboard (0163). */
export function Home() {
  const me = useMe(true);
  const [pref, , ready] = useHomeScreen();
  if (me.isLoading || !ready) return null;
  const chosen = homePath(pref, me.data?.effective.nav);
  const prefItem = pref && chosen === pref;
  const ws = defaultWorkspace(me.data);
  const omLanding = !prefItem && ws === 'om' && allowedWorkspaces(me.data).includes('om');
  return <Navigate to={omLanding ? workspaceRoute('om') : chosen} replace />;
}
