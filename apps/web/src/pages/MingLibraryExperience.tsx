import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ApiRequestError } from '../api/errors';
import { useI18n } from '../i18n/I18nContext';
import { Button } from '../ui/buttons';
import { Alert, CircularProgress } from '../ui/feedback';
import { RequestErrorPage } from './HttpErrorPage';
import { mingLibraryCatalog } from './ming-library-catalog';
import { readMingLibraryReaderState, readMingLibraryView } from './ming-library-view';
import {
  refreshVirtualLibraryBooks, virtualLibraryBooksQueryKey, fetchPublicVirtualLibraryBooks, publicVirtualLibraryBooksQueryKey,
  VIRTUAL_LIBRARY_BOOKS_REFRESH_INTERVAL, VIRTUAL_LIBRARY_BOOKS_STALE_TIME,
} from './virtual-library-query';
import './ming-library.css';

export const MING_LIBRARY_CHANNEL = 'humite:ming-library';

type SceneErrorState = { kind: 'sceneLoadError' | 'assetLoadError' } | { kind: 'raw'; message: string } | null;

/** Keep the imported scene local and connect its documented catalog API to the visible catalog. */
export function MingLibraryExperience() {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const { user, ready: authReady } = useAuth();
  const libraryReturn = user ? "/library/all" : "/library";
  const audience = user?.id ?? "anonymous";
  const location = useLocation();
  const restoredView = useRef(readMingLibraryReaderState(location.state)?.mingLibraryView ?? null);
  const queryClient = useQueryClient();
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [sceneErrorState, setSceneErrorState] = useState<SceneErrorState>(null);
  const [attempt, setAttempt] = useState(0);
  const query = useQuery({
    queryKey: user ? virtualLibraryBooksQueryKey(user.id, locale) : publicVirtualLibraryBooksQueryKey(locale),
    queryFn: ({signal}) => user ? refreshVirtualLibraryBooks(queryClient, locale, signal, user.id) : fetchPublicVirtualLibraryBooks(signal, locale),
    enabled: authReady,
    staleTime: VIRTUAL_LIBRARY_BOOKS_STALE_TIME,
    refetchInterval: VIRTUAL_LIBRARY_BOOKS_REFRESH_INTERVAL,
    refetchOnMount: 'always',
    placeholderData: (previousData, previousQuery) => {
      if (!previousData || !previousQuery) return undefined;
      if (user) {
        return previousQuery.queryKey[0] === 'books' && previousQuery.queryKey[2] === user.id
          ? previousData
          : undefined;
      }
      return previousQuery.queryKey[0] === 'display-books' ? previousData : undefined;
    },
  });
  const books = useMemo(() => query.data?.pages.flatMap(page => page.items) ?? [], [query.data]);
  const annotationsQuery = useQuery({
    queryKey: ['annotations', 'virtual-library', user?.id ?? 'anonymous'],
    queryFn: () => api.listAnnotations().catch(() => []),
    enabled: authReady && Boolean(user) && books.length > 0,
    staleTime: 60_000,
  });
  const quotesByBook = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const item of annotationsQuery.data ?? []) {
      const q = item.quote?.replace(/\s+/g, ' ').trim();
      if (!q || q.length < 10 || q.length > 120) continue;
      const list = map.get(item.bookId) ?? [];
      if (!list.includes(q) && list.length < 12) list.push(q);
      map.set(item.bookId, list);
    }
    return map;
  }, [annotationsQuery.data]);
  const catalog = useMemo(() => mingLibraryCatalog(books, window.location.origin, locale).map(item => {
    const quotes = quotesByBook.get(item.id);
    return quotes?.length ? { ...item, quotes } : item;
  }), [books, quotesByBook, locale]);
  const currentCatalog = useRef(catalog);
  currentCatalog.current = catalog;

  useEffect(() => { setReady(false); setSceneErrorState(null); }, [audience]);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frame.current?.contentWindow
        || !event.data || event.data.channel !== MING_LIBRARY_CHANNEL) return;
      if (event.data.type === 'ready') { setReady(true); setSceneErrorState(null); }
      if (event.data.type === 'catalog-applied') setSceneErrorState(null);
      if (event.data.type === 'back') navigate(libraryReturn);
      if (event.data.type === 'read-book' && typeof event.data.bookId === 'string'
        && currentCatalog.current.some(book => book.id === event.data.bookId)) {
        navigate(`/reader/${encodeURIComponent(event.data.bookId)}`, {
          state: {returnTo: '/virtual-library', libraryView: null, mingLibraryView: readMingLibraryView(event.data.view)},
        });
      }
      if (event.data.type === 'error') {
        setSceneErrorState(typeof event.data.message === 'string' && event.data.message
          ? { kind: 'raw', message: event.data.message }
          : { kind: 'sceneLoadError' });
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [navigate, libraryReturn]);

  useEffect(() => {
    if (ready && query.data) frame.current?.contentWindow?.postMessage({
      channel: MING_LIBRARY_CHANNEL, type: 'catalog', books: catalog, view: restoredView.current,
    }, window.location.origin);
  }, [ready, catalog, query.data]);

  const sceneError = !sceneErrorState
    ? null
    : sceneErrorState.kind === 'raw'
      ? sceneErrorState.message
      : t(`catalog.virtualLibrary.${sceneErrorState.kind}`);

  const denied = query.error instanceof ApiRequestError && [401, 403].includes(query.error.status);
  if ((query.isError && !query.data) || denied) return <RequestErrorPage error={query.error}
    onRetry={() => void query.refetch()} retrying={query.isFetching} recovery={t('catalog.virtualLibrary.syncRecovery')} />;
  if (!query.data) return <section className="ming-library-page ming-library-loading" aria-label={t('catalog.virtualLibrary.syncingBooksAriaLabel')}><CircularProgress /></section>;

  return <section className="ming-library-page" aria-label={t('catalog.virtualLibrary.sceneAriaLabel')}>
    <iframe key={`${audience}:${attempt}`} ref={frame} title={t('catalog.virtualLibrary.iframeTitle')}
      className="ming-library-frame" src="/assets/ming-library/index.html"
      allow="fullscreen" allowFullScreen
      onError={() => setSceneErrorState({ kind: 'assetLoadError' })}
      onLoad={() => frame.current?.contentWindow?.postMessage({channel: MING_LIBRARY_CHANNEL, type: 'host-ready'}, window.location.origin)} />
    {!ready && !sceneError && <div className="ming-library-loading" role="status" aria-label={t('catalog.virtualLibrary.loadingSceneAriaLabel')}><CircularProgress /></div>}
    {(sceneError || query.isError) && <div className="ming-library-feedback"><Alert severity="error"
      action={<Button onClick={() => {
        if (sceneError) {setReady(false); setSceneErrorState(null); setAttempt(value => value + 1);}
        void query.refetch();
      }}>{t('common.retry')}</Button>}>
      {sceneError ?? (query.error instanceof Error ? query.error.message : t('catalog.virtualLibrary.syncErrorFallback'))}
    </Alert></div>}
  </section>;
}
