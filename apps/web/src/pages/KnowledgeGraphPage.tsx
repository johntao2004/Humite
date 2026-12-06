import { usePermissions } from "../auth/permissions";
// 藏书楼图谱只显示书籍正文的知识点和关联；分析由用户显式触发。
// The library graph contains book evidence only; analysis starts explicitly on user action.
import { type NetworkGraphOptions } from '@ant-design/graphs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { _AntAlert as Alert, _AntButton as Button, Empty, Pagination, Skeleton, Tag } from '@/ui/antd';
import { Typography } from '@/ui/primitives';
import { Drawer } from '@/ui/overlays';
import { Checkbox } from '@/ui/forms';
import { TextField } from '@/ui/forms';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { useAiAvailability } from '../features/ai/useAiAvailability';
import { PageContainer, PageHeader } from '../components/PageHeader';
import type { BookKnowledge } from '../domain/types';
import { useIsMobileViewport } from '../hooks/useIsMobileViewport';
import { useI18n } from '../i18n/I18nContext';
import { tokens } from '../theme/tokens';
import { useHumiteTheme } from '../theme/HumiteThemeProvider';
import { buildKnowledgeGraph, filterBooksByNode, knowledgeKey, searchKnowledgeBooks } from './knowledge-graph-model';
import { fetchPublicVirtualLibraryBooks, fetchVirtualLibraryBooks } from './virtual-library-query';
import './knowledge-graph.css';

const KnowledgeNetwork = lazy(() => import('./KnowledgeNetwork').then(module => ({ default: module.KnowledgeNetwork })));

type GraphInstance = Parameters<NonNullable<NetworkGraphOptions['onReady']>>[0];
const PAGE_SIZE = 24;
const MAX_NODES = 160;
const NO_KNOWLEDGE: BookKnowledge[] = [];

export function KnowledgeGraphPage() {
  const { locale, t } = useI18n();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { mode } = useHumiteTheme();
  const isMobile = useIsMobileViewport();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const clearQuery = () => {
    if (!searchParams.has('q')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('q');
    setSearchParams(next, { replace: true });
  };
  const [page, setPage] = useState(1);
  const [drawer, setDrawer] = useState<'analysis' | null>(null);
  const [analysisQuery, setAnalysisQuery] = useState('');
  const [analysisLimit, setAnalysisLimit] = useState(PAGE_SIZE);
  const analysisListRef = useRef<HTMLDivElement | null>(null);
  const [selectedBooks, setSelectedBooks] = useState<string[]>([]);
  const [batchBusy, setBatchBusy] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [generating, setGenerating] = useState<string | null>(null);
  const [generationError, setGenerationError] = useState('');
  const [generationMessage, setGenerationMessage] = useState('');
  const graphRef = useRef<GraphInstance | null>(null);
  const { can, canVisit } = usePermissions();
  const canGenerate = Boolean(user) && can("knowledge.generate");
  const mayConfigure = can("settings.ai.edit") && Boolean(canVisit?.("/settings", "#services/ai"));
  const { requireAiAvailable, presentAiUnavailableError, dialog: aiAvailabilityDialog } = useAiAvailability(mayConfigure);
  const knowledgeQueryKey = ['book-knowledge', user?.id ?? 'guest'];
  const catalog = useQuery({
    queryKey: ['books', 'knowledge-graph', user?.id ?? 'guest', locale],
    queryFn: ({ signal }) => (user ? fetchVirtualLibraryBooks(signal, locale) : fetchPublicVirtualLibraryBooks(signal, locale)),
    enabled: Boolean(user) || can("knowledge.view"),
  });
  const knowledgeQuery = useQuery({
    queryKey: knowledgeQueryKey,
    queryFn: ({ signal }) => api.listBookKnowledge(signal),
    enabled: Boolean(user) || can("knowledge.view"),
    refetchInterval: generating ? false : 30000,
  });
  const knowledge = knowledgeQuery.data ?? NO_KNOWLEDGE;
  const knowledgeByBookId = useMemo(() => new Map(knowledge.map(item => [item.bookId, item])), [knowledge]);
  const selectedBookSet = useMemo(() => new Set(selectedBooks), [selectedBooks]);
  const books = useMemo(() => catalog.data?.pages.flatMap(value => value.items) ?? [], [catalog.data]);
  const matches = useMemo(() => searchKnowledgeBooks(books, knowledge, query, locale), [books, knowledge, locale, query]);
  const fullGraph = useMemo(() => buildKnowledgeGraph(knowledge, new Set(matches.map(book => book.id)), locale), [knowledge, locale, matches]);
  const data = useMemo(() => {
    const nodes = fullGraph.nodes.slice(0, MAX_NODES);
    const ids = new Set(nodes.map(node => node.id));
    return { nodes, edges: fullGraph.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)) };
  }, [fullGraph]);
  const selected = useMemo(() => selectedId ? fullGraph.nodes.find(node => node.id === selectedId) : undefined, [fullGraph.nodes, selectedId]);
  const filteredBooks = useMemo(() => filterBooksByNode(matches, selected), [matches, selected]);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filteredBooks.length / PAGE_SIZE)));
  const completed = useMemo(() => knowledge.filter(item => item.status === 'READY').length, [knowledge]);
  const options = useMemo<NetworkGraphOptions>(() => ({
    data,
    autoFit: 'view', padding: tokens.spacing[10], animation: false,
    node: { style: {
      size: node => Math.min(40, 14 + Number(node.data?.count ?? 1) * 3),
      fill: node => Number(node.data?.count) > 1 ? tokens.color.semantic.primary : tokens.color.semantic.accentTeal,
      stroke: 'transparent',
      labelText: node => String(node.data?.label ?? ''),
      labelFill: mode === 'NIGHT' ? tokens.color.semantic.textOnDark : tokens.color.semantic.textPrimary,
      labelFontSize: tokens.typography.fontSize.caption, labelPlacement: 'bottom',
      labelMaxWidth: 112, labelWordWrap: true, labelMaxLines: 2,
    }, state: { active: { lineWidth: 3, stroke: tokens.color.semantic.primary }, inactive: { opacity: 0.2 } } },
    edge: { style: { stroke: tokens.color.semantic.border, lineWidth: 1 }, state: { inactive: { opacity: 0.12 } } },
    layout: { type: 'd3-force', link: { distance: 100 }, collide: { radius: 38 }, manyBody: { strength: -260 }, x: {}, y: {} },
    behaviors: isMobile ? ['drag-canvas', 'zoom-canvas', 'drag-element'] : ['drag-canvas', 'zoom-canvas', 'drag-element', { type: 'hover-activate', degree: 1 }],
    onReady: graph => {
      graphRef.current = graph;
      graph.on('node:click', event => { if ('target' in event && event.target && 'id' in event.target) { const id = String(event.target.id); setSelectedId(previous => previous === id ? null : id); setPage(1); } });
      graph.on('canvas:click', () => { setSelectedId(null); setPage(1); });
    },
    onDestroy: () => { graphRef.current = null; },
  }), [data, isMobile, mode]);

  const analysisBooks = useMemo(() => searchKnowledgeBooks(books, [], analysisQuery, locale), [analysisQuery, books, locale]);
  const visibleAnalysisBooks = analysisBooks.slice(0, analysisLimit);
  const toggleBook = (id: string, checked: boolean) => setSelectedBooks(current => checked ? [...new Set([...current, id])] : current.filter(value => value !== id));

  async function analyzeSelection() {
    if (batchBusy || !selectedBooks.length) return;
    void requireAiAvailable(() => { void runAnalysis(); });
  }

  async function runAnalysis() {
    if (batchBusy || !selectedBooks.length) return;
    const requestedBooks = [...selectedBooks];
    setBatchBusy(true); setGenerationError(''); setGenerationMessage('');
    let completedCount = 0;
    const failures: string[] = [];
    const failedIds = new Set<string>();
    for (let index = 0; index < requestedBooks.length; index++) {
      const bookId = requestedBooks[index];
      setGenerating(bookId);
      try {
        const items = await api.generateBookKnowledge(bookId);
        queryClient.setQueryData(knowledgeQueryKey, items);
        completedCount++;
      } catch (error) {
        if (presentAiUnavailableError(error)) {
          requestedBooks.slice(index).forEach(id => failedIds.add(id));
          break;
        }
        failedIds.add(bookId); failures.push(error instanceof Error && error.message.trim() ? error.message : t('knowledge.page.extractFailedFallback'));
      }
    }
    if (completedCount) setGenerationMessage(t('knowledge.page.completedSummary', { count: completedCount }));
    if (failures.length) setGenerationError(t('knowledge.page.failedSummary', { count: failures.length, reason: failures[0] }));
    setSelectedBooks(current => current.filter(id => failedIds.has(id)));
    setGenerating(null); setBatchBusy(false);
  }

  const pending = catalog.isPending || knowledgeQuery.isPending;
  const error = catalog.isError || knowledgeQuery.isError;
  const clearSelection = () => {
    setSelectedId(null);
    setPage(1);
  };
  const detailsBody = selected ? <>
    <div className="bk-knowledge-selection"><Typography component="h2">{selected.data.label}</Typography><Button onClick={clearSelection}>{t('knowledge.page.clearSelection')}</Button></div>
    <section aria-label={t('knowledge.page.resultsAriaLabel')}><Tag>{t('knowledge.page.relatedBooksCount', { count: filteredBooks.length })}</Tag>
      <div className="bk-knowledge-related-books">{filteredBooks.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE).map(book => {
        const analysis = knowledgeByBookId.get(book.id);
        const evidence = analysis?.points.find(point => knowledgeKey(point.name, locale) === selected.id);
        return <article key={book.id} className="bk-knowledge-related-book"><Typography component="h3"><Link to={`/reader/${book.id}`}>{book.title}</Link></Typography><span>{book.author}</span>
          {analysis && <small>{t('knowledge.page.analyzedProgress', { sampled: analysis.sampledSections, total: analysis.totalSections, unit: book.format === 'PDF' ? t('knowledge.page.unitPage') : t('knowledge.page.unitChapter') })}</small>}
          {evidence && <blockquote><p>{evidence.quote}</p><Link to={`/reader/${book.id}?locator=${encodeURIComponent(book.format === 'PDF' ? `pdf:page=${Number(evidence.locator.replace('page:', ''))}` : evidence.locator)}`}>{t('knowledge.page.viewSourceLocator', { locator: evidence.locator })}</Link></blockquote>}
        </article>;
      })}</div>
      {filteredBooks.length > PAGE_SIZE && <Pagination size="small" current={currentPage} pageSize={PAGE_SIZE} total={filteredBooks.length} showSizeChanger={false} onChange={setPage} />}
    </section>
  </> : null;
  return <PageContainer>
    <PageHeader title={t('knowledge.page.title')} action={
      <div className="bk-knowledge-header-actions">
        <div className="bk-knowledge-controls" role="group" aria-label={t('knowledge.page.controlsAriaLabel')}>
          <Button onClick={() => { clearSelection(); clearQuery(); void graphRef.current?.fitView(); }}>{t('knowledge.page.resetView')}</Button>
        </div>
        {canGenerate && <Button onClick={() => setDrawer('analysis')}>{batchBusy ? t('knowledge.page.analyzingButton') : t('knowledge.page.analyzeButton')}</Button>}
      </div>
    } />
    <section className="bk-knowledge" aria-label={t('knowledge.page.workspaceAriaLabel')}>
      <div className={`bk-knowledge-workspace${selected ? ' has-selection' : ''}`}>
        <div className="bk-knowledge-canvas" aria-label={t('knowledge.page.canvasAriaLabel')}>
          {error ? <Alert type="error" showIcon title={t('knowledge.page.loadError')} action={<Button onClick={() => { void catalog.refetch(); void knowledgeQuery.refetch(); }}>{t('common.retry')}</Button>} />
            : pending ? <Skeleton active paragraph={{ rows: 10 }} />
            : !data.nodes.length ? <div className="bk-knowledge-empty"><Empty description={query ? t('knowledge.page.emptySearch') : t('knowledge.page.emptyAll')} />{query ? <Button onClick={clearQuery}>{t('knowledge.page.clearSearch')}</Button> : null}</div>
            : <><Suspense fallback={<Skeleton active paragraph={{ rows: 10 }} />}><KnowledgeNetwork key={mode} options={options} /></Suspense><div className="bk-knowledge-zoom"><Button aria-label={t('knowledge.page.zoomInAriaLabel')} onClick={() => void graphRef.current?.zoomBy(1.25)}>＋</Button><Button aria-label={t('knowledge.page.zoomOutAriaLabel')} onClick={() => void graphRef.current?.zoomBy(0.8)}>−</Button><Button onClick={() => void graphRef.current?.fitView()}>{t('knowledge.page.fitView')}</Button></div></>}
        </div>
        {!isMobile && selected && <aside className="bk-knowledge-details" aria-label={t('knowledge.page.detailsAriaLabel')}>{detailsBody}</aside>}
      </div>
      <div className="bk-knowledge-footer"><div className="bk-knowledge-summary"><div className="bk-knowledge-legend"><span><i style={{ background: tokens.color.semantic.accentTeal }} />{t('knowledge.page.legendSingle')}</span><span><i style={{ background: tokens.color.semantic.primary }} />{t('knowledge.page.legendMulti')}</span></div><span>{t('knowledge.page.footerSummary', { completed, total: books.length })}</span></div></div>
    </section>
    {isMobile && <Drawer open={Boolean(selected)} onClose={clearSelection} anchor="bottom" title={selected?.data.label ?? t('knowledge.page.mobileDetailsTitle')} slotProps={{ paper: { sx: { height: 'min(68dvh, 520px)', borderRadius: '16px 16px 0 0' } } }}>
      {selected && <div className="bk-knowledge-drawer-body">{detailsBody}</div>}
    </Drawer>}
    {canGenerate && <Drawer open={drawer === 'analysis'} onClose={() => setDrawer(null)} anchor="right" title={t('knowledge.page.drawerTitle')} slotProps={{ paper: { sx: { width: `min(100vw, ${tokens.layout.touchTarget * 10}px)` } } }}>
      <div className="bk-knowledge-drawer-body">
        <TextField aria-label={t('knowledge.page.searchBooksAriaLabel')} placeholder={t('knowledge.page.searchBooksPlaceholder')} value={analysisQuery} onChange={event => { setAnalysisQuery(event.target.value); setAnalysisLimit(PAGE_SIZE); if (analysisListRef.current) analysisListRef.current.scrollTop = 0; }} />
        <div className="bk-knowledge-analysis-summary"><Checkbox disabled={batchBusy || !visibleAnalysisBooks.length} checked={Boolean(visibleAnalysisBooks.length) && visibleAnalysisBooks.every(book => selectedBookSet.has(book.id))} onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
          const visibleIds = new Set(visibleAnalysisBooks.map(book => book.id));
          setSelectedBooks(current => event.target.checked ? [...new Set([...current, ...visibleIds])] : current.filter(id => !visibleIds.has(id)));
        }}>{t('knowledge.page.selectLoaded')}</Checkbox><span>{t('knowledge.page.selectedCount', { count: selectedBooks.length })}</span></div>
        <div className="bk-knowledge-analysis-list" ref={analysisListRef} role="region" aria-label={t('knowledge.page.analysisListAriaLabel')} tabIndex={0} onScroll={event => { const list = event.currentTarget; if (list.scrollHeight - list.scrollTop - list.clientHeight <= tokens.layout.touchTarget) setAnalysisLimit(current => Math.min(current + PAGE_SIZE, analysisBooks.length)); }}>{visibleAnalysisBooks.map(book => {
          const analysis = knowledgeByBookId.get(book.id);
          return <div key={book.id} className="bk-knowledge-analysis-row"><Checkbox aria-label={t('knowledge.page.selectBookAriaLabel', { title: book.title })} checked={selectedBookSet.has(book.id)} disabled={batchBusy} onChange={(event: React.ChangeEvent<HTMLInputElement>) => toggleBook(book.id, event.target.checked)} /><span><strong>{book.title}</strong><small>{book.author}</small></span><small>{generating === book.id ? t('knowledge.page.statusGenerating') : analysis?.status === 'READY' ? t('knowledge.page.statusReady', { points: analysis.points.length, sampled: analysis.sampledSections, total: analysis.totalSections, unit: book.format === 'PDF' ? t('knowledge.page.unitPage') : t('knowledge.page.unitChapter') }) : analysis?.status === 'FAILED' ? t('knowledge.page.statusFailed') : t('knowledge.page.statusUnanalyzed')}</small></div>;
        })}{!analysisBooks.length && <Empty description={t('knowledge.page.emptyAnalysisBooks')} />}</div>
        {generationError && <Alert type="error" showIcon title={generationError} />}
        {generationMessage && <Alert type="success" showIcon title={generationMessage} />}
        <Button type="primary" block loading={batchBusy} disabled={!selectedBooks.length || batchBusy} onClick={() => void analyzeSelection()}>{t('knowledge.page.startAnalysis')}</Button>
      </div>
    </Drawer>}
    {aiAvailabilityDialog}
  </PageContainer>;
}
