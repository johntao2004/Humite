import type { BookKnowledge } from '../domain/types';
import { getActiveLocale } from '../i18n/active-locale';
import { compareLocaleText, toLocaleLower } from '../i18n/format';
import type { AppLocale } from '../i18n/types';

export interface KnowledgeNode {
  [key: string]: unknown;
  id: string;
  data: { label: string; bookIds: string[]; count: number };
}
export interface KnowledgeGraphData {
  nodes: KnowledgeNode[];
  edges: { source: string; target: string; data: { count: number } }[];
}
export const knowledgeKey = (name: string, locale: AppLocale = getActiveLocale()) =>
  toLocaleLower(name.normalize('NFKC').trim().replace(/\s+/g, ' '), locale);

// 每个节点都须有原文证据；边表示同书共现，不表示推断的因果关系。
/** Every node has source-text evidence. Edges mean co-occurrence in a book, not inferred causality. */
export function buildKnowledgeGraph(
  knowledge: BookKnowledge[],
  bookIds: Set<string>,
  locale: AppLocale = getActiveLocale(),
): KnowledgeGraphData {
  const nodes = new Map<string, KnowledgeNode>();
  const bookSets = new Map<string, Set<string>>();
  const edges = new Map<string, { source: string; target: string; data: { count: number } }>();
  for (const item of knowledge) {
    if (!bookIds.has(item.bookId)) continue;
    const ids = new Set<string>();
    for (const point of item.points) {
      const id = knowledgeKey(point.name, locale);
      if (!id || !point.quote || !point.locator) continue;
      let node = nodes.get(id);
      let nodeBooks = bookSets.get(id);
      if (!node || !nodeBooks) {
        nodeBooks = new Set<string>();
        node = { id, data: { label: point.name, bookIds: [], count: 0 } };
        nodes.set(id, node);
        bookSets.set(id, nodeBooks);
      }
      if (!nodeBooks.has(item.bookId)) {
        nodeBooks.add(item.bookId);
        node.data.bookIds.push(item.bookId);
        node.data.count = nodeBooks.size;
      }
      ids.add(id);
    }
    const sorted = [...ids].sort((left, right) => compareLocaleText(left, right, locale));
    for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) {
      const key = `${sorted[i]}\0${sorted[j]}`;
      let edge = edges.get(key);
      if (!edge) {
        edge = { source: sorted[i], target: sorted[j], data: { count: 0 } };
        edges.set(key, edge);
      }
      edge.data.count++;
    }
  }
  return {
    nodes: [...nodes.values()].sort((a, b) => b.data.count - a.data.count || compareLocaleText(a.id, b.id, locale)),
    edges: [...edges.values()],
  };
}

export function searchKnowledgeBooks<T extends { id: string; title: string; author: string }>(
  books: T[],
  knowledge: BookKnowledge[],
  query: string,
  locale: AppLocale = getActiveLocale(),
): T[] {
  const value = knowledgeKey(query, locale);
  if (!value) return books;
  const matched = new Set(knowledge.filter(item => item.points.some(point => knowledgeKey(point.name, locale).includes(value))).map(item => item.bookId));
  return books.filter(book => matched.has(book.id) || [book.title, book.author].some(text => knowledgeKey(text, locale).includes(value)));
}
export function filterBooksByNode<T extends { id: string }>(books: T[], node?: KnowledgeNode): T[] {
  if (!node) return books;
  const ids = new Set(node.data.bookIds);
  return books.filter(book => ids.has(book.id));
}
