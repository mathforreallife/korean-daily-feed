import { useEffect } from 'react';
import { ROUTES, href } from './routes';
import { useRoute } from './useRoute';
import { HomeScreen } from '../screens/HomeScreen';
import { PlaceholderScreen } from '../screens/PlaceholderScreen';
import { NotFoundScreen } from '../screens/NotFoundScreen';

const NAV_IDS = ['home', 'review', 'hangul', 'words', 'settings'] as const;

export function App() {
  const route = useRoute();
  const meta = ROUTES.find((r) => r.id === route.id);

  useEffect(() => {
    document.title = meta && meta.id !== 'home' ? `${meta.title} · Korean` : 'Korean Daily Feed';
    window.scrollTo(0, 0);
  }, [meta]);

  let screen;
  if (route.id === 'home') screen = <HomeScreen />;
  else if (route.id === 'not-found') screen = <NotFoundScreen />;
  else screen = <PlaceholderScreen title={meta?.title ?? ''} />;

  return (
    <div className="app">
      <main className="app-main" id="main">
        {screen}
      </main>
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
    </div>
  );
}
