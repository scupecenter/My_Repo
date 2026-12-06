import { Navigate } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { homePath, useHomeScreen } from '@/lib/homePref';

/** The page after sign-in and on "/": the screen the person chose or the organization set (N-082; deep review item 20, the home_screen appearance dimension, migration 4071), else My Work, or the Dashboard for someone whose only viewable module is the dashboard (0163). */
export function Home() {
  const me = useMe(true);
  const [pref, , ready] = useHomeScreen();
  if (me.isLoading || !ready) return null;
  return <Navigate to={homePath(pref, me.data?.effective.nav)} replace />;
}
