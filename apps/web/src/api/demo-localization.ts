import { getDemoBooks, getDemoRecycleBin, getDemoUsers } from "../data/demo";
import { getActiveLocale } from "../i18n/active-locale";
import { translate } from "../i18n/messages";
import { DEFAULT_LOCALE } from "../i18n/types";
import type {
  AiProviderModelOption,
  AiSettings,
  AppLocale,
  Book,
  BooklistKind,
  BooklistVisibility,
  LibraryRoot,
  ManagedUser,
  MetadataProviderSettings,
  RecycleBinEntry,
  SiteSettings,
} from "../domain/types";

export interface DemoCategory {
  id: string;
  name: string;
  description?: string;
  bookIds: string[];
}

export interface DemoBooklist {
  id: string;
  ownerId: string;
  ownerDisplayName: string;
  kind: BooklistKind;
  visibility: BooklistVisibility;
  title: string;
  description?: string;
  bookIds: string[];
  revision: number;
  updatedAt: string;
}

const editedDemoBookIds = new Set<string>();
const renamedDemoBookIds = new Set<string>();
const editedDemoCategoryIds = new Set<string>();
const editedDemoBooklistIds = new Set<string>();

export function markDemoBookEdited(bookId: string): void {
  editedDemoBookIds.add(bookId);
}

export function markDemoBookRenamed(bookId: string): void {
  renamedDemoBookIds.add(bookId);
}

export function markDemoCategoryEdited(categoryId: string): void {
  editedDemoCategoryIds.add(categoryId);
}

export function markDemoBooklistEdited(booklistId: string): void {
  editedDemoBooklistIds.add(booklistId);
}

const demoCategoryEn: Record<string, { name: string; description: string }> = {
  "category-literature": {
    name: "Literature & Narrative",
    description: "Novels, essays, and stories meant to be entered unhurriedly.",
  },
  "category-nature": {
    name: "Nature Observation",
    description: "From a single leaf to a coastline, recording subtle shifts in the world.",
  },
  "category-journey": {
    name: "Travel & Places",
    description: "Lighthouses, cities, mountains, and paths leading afar.",
  },
  "category-reading": {
    name: "Reading Life",
    description: "Personal reflections on books, time, and the craft of reading.",
  },
};

const demoBooklistEn: Record<string, { title: string; description: string }> = {
  "booklist-autumn": {
    title: "Autumn Slow Reading",
    description: "Four books suited to open slowly on early-dusk evenings.",
  },
  "booklist-weekend": {
    title: "Weekend Shared Reading",
    description: "This weekend, set out from the lighthouse and return to the coastline.",
  },
  "booklist-private": {
    title: "Nature Notes to Read",
    description: "Set aside for the next quiet afternoon.",
  },
  "booklist-public": {
    title: "Lighthouses and Horizons",
    description: "A handful of books about setting out, waiting, and returning.",
  },
};

export const DEMO_AI_MODELS: Record<string, AiProviderModelOption[]> = {
  openai: [
    { id: "gpt-5.2", label: "GPT-5.2" },
    { id: "gpt-5.1", label: "GPT-5.1" },
    { id: "gpt-5-mini", label: "GPT-5 mini" },
    { id: "gpt-4.1", label: "GPT-4.1" },
    { id: "gpt-4.1-mini", label: "GPT-4.1 mini" },
    { id: "gpt-4o-mini", label: "GPT-4o mini" },
  ],
  deepseek: [
    { id: "deepseek-chat", label: "deepseek-chat" },
    { id: "deepseek-reasoner", label: "deepseek-reasoner" },
  ],
  zhipu: [
    { id: "glm-5.1", label: "GLM-5.1" },
    { id: "glm-5", label: "GLM-5" },
    { id: "glm-4.7", label: "GLM-4.7" },
    { id: "glm-4.7-flash", label: "GLM-4.7 Flash" },
    { id: "glm-4.5-flash", label: "GLM-4.5 Flash" },
  ],
  qwen: [
    { id: "qwen3-max", label: "qwen3-max" },
    { id: "qwen-plus", label: "qwen-plus" },
    { id: "qwen3.5-plus", label: "qwen3.5-plus" },
    { id: "qwen-flash", label: "qwen-flash" },
    { id: "qwen-turbo", label: "qwen-turbo" },
  ],
  siliconflow: [
    { id: "Qwen/Qwen3-32B", label: "Qwen/Qwen3-32B" },
    { id: "Qwen/Qwen3-14B", label: "Qwen/Qwen3-14B" },
    { id: "Qwen/Qwen3-8B", label: "Qwen/Qwen3-8B" },
    { id: "Pro/deepseek-ai/DeepSeek-V3", label: "Pro/deepseek-ai/DeepSeek-V3" },
    { id: "Pro/deepseek-ai/DeepSeek-R1", label: "Pro/deepseek-ai/DeepSeek-R1" },
  ],
  anthropic: [
    { id: "claude-opus-4-8", label: "claude-opus-4-8" },
    { id: "claude-sonnet-4-6", label: "claude-sonnet-4-6" },
    { id: "claude-haiku-4-5-20251001", label: "claude-haiku-4-5-20251001" },
  ],
  gemini: [
    { id: "gemini-3.6-flash", label: "gemini-3.6-flash" },
    { id: "gemini-3.5-flash", label: "gemini-3.5-flash" },
    { id: "gemini-3.1-pro-preview", label: "gemini-3.1-pro-preview" },
  ],
  ollama: [
    { id: "qwen3", label: "qwen3" },
    { id: "deepseek-r1", label: "deepseek-r1" },
    { id: "llama3.3", label: "llama3.3" },
    { id: "gemma3", label: "gemma3" },
  ],
};

const libraryRoots: LibraryRoot[] = [
  {
    id: "root-main",
    name: "家庭藏书",
    configuredPath: "/library/main",
    canonicalPath: "/library/main",
    status: "ONLINE",
    canRead: true,
    canWrite: true,
    canAtomicMove: true,
    canStage: true,
    freeBytes: 1_482_400_000_000,
    lastCapabilityCheckAt: "2026-08-20T04:58:00Z",
    lastScanAt: "2026-08-20T04:55:00Z",
  },
  {
    id: "root-archive",
    name: "旧书归档",
    configuredPath: "/library/archive",
    canonicalPath: "/library/archive",
    status: "READ_ONLY",
    canRead: true,
    canWrite: false,
    canAtomicMove: false,
    canStage: false,
    freeBytes: 286_700_000_000,
    lastCapabilityCheckAt: "2026-08-20T04:58:00Z",
    lastScanAt: "2026-08-20T04:40:00Z",
  },
];

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  name: "Humite",
  tagline: "电子图书馆",
  description: "你的 NAS 私人电子图书馆",
  keywords: "",
  publicUrl: "",
  allowIndexing: false,
  virtualLibraryEnabled: true,
  icpNumber: "",
  policeNumber: "",
  copyright: "",
  contactEmail: "",
  defaultLanguage: DEFAULT_LOCALE,
};

export function getDemoLibraryRoots(locale: AppLocale = getActiveLocale()): LibraryRoot[] {
  return libraryRoots.map((root) => {
    if (root.id === "root-main") {
      return { ...root, name: locale === "en" ? "Family Library" : "家庭藏书" };
    }
    if (root.id === "root-archive") {
      return { ...root, name: locale === "en" ? "Book Archive" : "旧书归档" };
    }
    return root;
  });
}

export function getDefaultSiteSettings(locale: AppLocale = getActiveLocale()): SiteSettings {
  if (locale === "zh-CN") return { ...DEFAULT_SITE_SETTINGS };
  return {
    ...DEFAULT_SITE_SETTINGS,
    tagline: translate(locale, "common.defaultSiteTagline"),
    description: translate(locale, "common.defaultSiteDescription"),
  };
}

export function localizeDemoCategory(category: DemoCategory, locale: AppLocale = getActiveLocale()): DemoCategory {
  if (locale !== "en" || editedDemoCategoryIds.has(category.id)) return category;
  const localized = demoCategoryEn[category.id];
  return localized ? { ...category, name: localized.name, description: localized.description } : category;
}

export function localizeDemoBooklist(booklist: DemoBooklist, locale: AppLocale = getActiveLocale()): DemoBooklist {
  const owner = getDemoUsers(locale).find((candidate) => candidate.id === booklist.ownerId);
  const localizedOwnerName = owner?.displayName ?? booklist.ownerDisplayName;
  if (locale !== "en" || editedDemoBooklistIds.has(booklist.id)) {
    return { ...booklist, ownerDisplayName: localizedOwnerName };
  }
  const localized = demoBooklistEn[booklist.id];
  return localized
    ? { ...booklist, title: localized.title, description: localized.description, ownerDisplayName: localizedOwnerName }
    : { ...booklist, ownerDisplayName: localizedOwnerName };
}

export function localizeDemoBook(book: Book, locale: AppLocale = getActiveLocale()): Book {
  const base = getDemoBooks(locale).find((candidate) => candidate.id === book.id);
  if (!base) return book;
  const isEdited = editedDemoBookIds.has(book.id);
  const isRenamed = renamedDemoBookIds.has(book.id);
  return {
    ...book,
    title: isEdited ? book.title : base.title,
    author: isEdited ? book.author : base.author,
    series: isEdited ? book.series : base.series,
    description: isEdited ? book.description : base.description,
    wordCount: isEdited ? book.wordCount : base.wordCount,
    tags: isEdited ? book.tags : [...base.tags],
    libraryRoot: base.libraryRoot,
    relativePath: isRenamed || isEdited ? book.relativePath : base.relativePath,
  };
}

export function localizeDemoUser(user: ManagedUser, locale: AppLocale = getActiveLocale()): ManagedUser {
  const base = getDemoUsers(locale).find((candidate) => candidate.id === user.id);
  return base ? { ...user, displayName: base.displayName } : user;
}

export function localizeDemoRecycleEntry(entry: RecycleBinEntry, locale: AppLocale = getActiveLocale()): RecycleBinEntry {
  const baseTrash = getDemoRecycleBin(locale).find((candidate) => candidate.id === entry.id);
  if (baseTrash) return baseTrash;
  const baseBook = getDemoBooks(locale).find((candidate) => candidate.id === entry.bookId);
  if (!baseBook) return entry;
  const isEdited = editedDemoBookIds.has(entry.bookId);
  const isRenamed = renamedDemoBookIds.has(entry.bookId);
  return {
    ...entry,
    bookTitle: isEdited ? entry.bookTitle : baseBook.title,
    bookAuthor: isEdited ? entry.bookAuthor : baseBook.author,
    originalPath: isRenamed || isEdited ? entry.originalPath : `${baseBook.libraryRoot}/${baseBook.relativePath}`,
    deletedBy: locale === "en" ? "Lin" : "林",
  };
}

export function localizeDemoAiSettings(settings: AiSettings, locale: AppLocale): AiSettings {
  return {
    ...settings,
    providers: settings.providers.map((provider) => {
      if (provider.id === "zhipu") {
        return { ...provider, label: locale === "en" ? "Zhipu AI" : "智谱" };
      }
      if (provider.id === "qwen") {
        return { ...provider, label: locale === "en" ? "Qwen" : "通义千问" };
      }
      if (provider.id === "ollama") {
        return { ...provider, label: locale === "en" ? "Ollama (Local)" : "Ollama（本地）" };
      }
      return provider;
    }),
  };
}

export function localizeDemoMetadataProviders(settings: MetadataProviderSettings, locale: AppLocale): MetadataProviderSettings {
  return {
    providers: settings.providers.map((provider) => ({
      ...provider,
      description: provider.id === "OPEN_LIBRARY"
        ? translate(locale, "errors.demoOpenLibraryDesc")
        : translate(locale, "errors.demoWikidataDesc"),
    })),
  };
}
