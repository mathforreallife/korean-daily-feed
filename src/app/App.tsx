import { useEffect, useState } from 'react';
import { ROUTES, href } from './routes';
import { useRoute } from './useRoute';
import { useSession } from './useSession';
import { HomeScreen } from '../screens/HomeScreen';
import { LessonScreen } from '../screens/LessonScreen';
import { LoginScreen } from '../screens/LoginScreen';
import { NotFoundScreen } from '../screens/NotFoundScreen';
import { PlaceholderScreen } from '../screens/PlaceholderScreen';
import { SettingsScreen } from '../screens/SettingsScreen';

const NAV_IDS = ['home', 'review', 'hangul', 'words', 'settings'] as const;

export function App() {
  const session = useSession();
  const route = useRoute();
  // True while the lesson player runs: full screen, no tab bar.
  const [lessonFullScreen, setLessonFullScreen] = useState(false);
  const meta = ROUTES.find((r) => r.id === route.id);

  useEffect(() => {
    document.title = meta && meta.id !== 'home' ? `${meta.title} · Korean` : 'Korean Daily Feed';
    window.scrollTo(0, 0);
  }, [meta]);

  if (session.status === 'loading') {
    return <main className="app-main" aria-busy="true" />;
  }
  if (session.status === 'not-configured') {
    return (
      <main className="app-main">
        <section className="screen">
          <h1>Setup needed</h1>
          <p className="muted">
            {import.meta.env.PROD
              ? 'This build has no Supabase connection. Add the VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY repository variables and redeploy.'
              : 'Supabase isn’t configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to .env.local and restart.'}
          </p>
        </section>
      </main>
    );
  }
  if (session.status === 'signed-out') {
    return <LoginScreen />;
  }

  let screen;
  if (route.id === 'home') screen = <HomeScreen />;
  else if (route.id === 'lesson')
    screen = (
      <LessonScreen key={route.params.join('/')} params={route.params} onFullScreenChange={setLessonFullScreen} />
    );
  else if (route.id === 'settings') screen = <SettingsScreen email={session.session.user.email} />;
  else if (route.id === 'not-found') screen = <NotFoundScreen />;
  else screen = <PlaceholderScreen title={meta?.title ?? ''} />;

  const fullScreen = route.id === 'lesson' && lessonFullScreen;

  return (
    <div className={fullScreen ? 'app lesson-fullscreen' : 'app'}>
      <main className="app-main" id="main">
        {screen}
      </main>
      {!fullScreen && (
        <nav className="tabbar" aria-label="Main">
          {NAV_IDS.map((id) => {
            const r = ROUTES.find((x) => x.id === id)!;
            const active = route.id === id;
            return (
              <a
                key={id}
                href={href(id)}
                className={active ? 'tab active' : 'tab'}
                aria-current={active ? 'page' : undefined}
              >
                {'tab' in r ? r.tab : r.title}
              </a>
            );
          })}
        </nav>
      )}
    </div>
  );
}
