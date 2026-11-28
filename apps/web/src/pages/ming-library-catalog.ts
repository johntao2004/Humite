import type { Book } from '../domain/types';
import { themaPath } from '../domain/thema';
import { getActiveLocale } from '../i18n/active-locale';
import { translate } from '../i18n/messages';
import type { AppLocale } from '../i18n/types';

export type MingLibraryCatalogBook = Pick<Book, "id" | "title" | "author" | "coverUrl" | "description" | "format" | "status" | "subjectCodes">;

/** The scene receives bibliographic fields only, never NAS paths or file fingerprints. */
export interface MingLibraryBook {
  id: string;
  title: string;
  author: string;
  coverUrl: string;
  category: string;
  description: string;
  format: Book['format'];
  readUrl: string;
  quotes?: string[];
}

export function mingLibraryCatalog(books: readonly MingLibraryCatalogBook[], origin: string, locale: AppLocale = getActiveLocale()): MingLibraryBook[] {
  const seen = new Set<string>();
  return books.filter(book => {
    if (book.status !== 'AVAILABLE' || seen.has(book.id)) return false;
    seen.add(book.id);
    return true;
  }).map(book => {
    let coverUrl = '';
    try {
      const cover = new URL(book.coverUrl, origin);
      if (book.coverUrl && cover.origin === origin && ['http:', 'https:'].includes(cover.protocol)) coverUrl = cover.href;
    } catch { /* The scene can render a title cover when the stored cover is unavailable. */ }
    return {
      id: book.id, title: book.title, author: book.author, coverUrl,
      category: book.subjectCodes?.[0] ? themaPath(book.subjectCodes[0], locale) : translate(locale, 'catalog.virtualLibrary.uncategorized'),
      description: book.description, format: book.format,
      readUrl: `${origin}/reader/${encodeURIComponent(book.id)}`,
    };
  });
}
