import { Navigate } from 'react-router-dom';
import { QueryError } from '@/components/States';
import { useMe } from '@/api/hooks';
import { homePath, useHomeScreen } from '@/lib/homePref';

/** The page after sign-in and on "/": the screen the person chose (N-082), else My Work, or the Dashboard for someone whose only viewable module is the dashboard (0163). */
export function Home() {
  const me = useMe(true);
  const [pref, , ready] = useHomeScreen();
  if (me.isLoading || !ready) return null;
  if (me.isError) return <QueryError error={me.error} onRetry={() => me.refetch()} testid="home-error" />;
  return <Navigate to={homePath(pref, me.data?.effective.nav)} replace />;
}
