export type UserRole = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
export type UserStatus = "ACTIVE" | "DISABLED";
export type BookFormat = "EPUB" | "PDF";
export type BookFileStatus = "AVAILABLE" | "OPERATING" | "TRASHED" | "MISSING" | "DELETED";
export type FileOperationType = "RENAME" | "MOVE" | "TRASH" | "RESTORE" | "WRITE_METADATA" | "PURGE";
export type FileOperationStatus = "PLANNED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "ROLLED_BACK";
export type AnnotationType = "HIGHLIGHT" | "NOTE" | "BOOKMARK";
export type AnnotationStyle = "HIGHLIGHT" | "UNDERLINE" | "BOLD";
export type HighlightColor = "YELLOW" | "GREEN" | "PINK" | "BLUE" | "ORANGE";
export type AnnotationColor = HighlightColor | "CORAL" | "GOLD" | "TEAL";
export type BookUploadStatus = "RECEIVING" | "INSPECTING" | "ENRICHING" | "READY_FOR_REVIEW" | "COMMITTING" | "SUCCEEDED" | "DUPLICATE" | "FAILED" | "CANCELLED" | "EXPIRED";
export type MetadataSource = "FILE" | "FILENAME" | "OPEN_LIBRARY" | "WIKIDATA" | "AI" | "MANUAL";
export type CoverSource = "EMBEDDED" | "PDF_FIRST_PAGE" | "OPEN_LIBRARY" | "CUSTOM" | "GENERATED";
export type ReaderFontSource = "PRESET" | "CUSTOM";
export type ReaderFontKind = "SERIF" | "SANS";
export type ReaderFontStatus = "ENABLED" | "DISABLED";
export type BooklistKind = "OFFICIAL" | "PERSONAL";
export type BooklistVisibility = "PRIVATE" | "MEMBERS" | "PUBLIC";
export type AppLocale = "zh-CN" | "en";

export interface SiteSettings {
  name: string;
  tagline: string;
  description: string;
  keywords: string;
  publicUrl: string;
  allowIndexing: boolean;
  virtualLibraryEnabled: boolean;
  icpNumber: string;
  policeNumber: string;
  copyright: string;
  contactEmail: string;
  defaultLanguage: AppLocale;
}

export interface ReaderFont {
  id: string;
  displayName: string;
  familyName: string;
  kind: ReaderFontKind;
  source: ReaderFontSource;
  status: ReaderFontStatus;
  format?: "WOFF2" | "WOFF" | "TTF" | "OTF";
  contentUrl?: string;
  licenseNote?: string;
  createdAt?: string;
}

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  mustChangePassword: boolean;
  canChangePasswordWithoutCurrent?: boolean;
  preferredLanguage: AppLocale | null;
}

export interface ChangePasswordInput {
  newPassword: string;
  currentPassword?: string;
}

export interface ManagedUser extends SessionUser {
  status: UserStatus;
  createdAt: string;
  lastLoginAt?: string;
}

export interface Book {
  id: string;
  fileId?: string;
  title: string;
  author: string;
  series?: string;
  description: string;
  format: BookFormat;
  coverUrl: string;
  progress: number;
  wordCount?: string;
  addedAt: string;
  libraryRoot: string;
  relativePath: string;
  fingerprint: string;
  status: BookFileStatus;
  tags: string[];
  // 持久化的国际学科分类代码，使用 Thema 1.6。
  /** Persisted international subject codes (Thema 1.6). */
  subjectCodes?: string[];
  isRead?: boolean;
  archived?: boolean;
}

export interface BookPage {
  items: Book[];
  nextCursor?: string;
}

export interface DisplayBook {
  id: string;
  title: string;
  author: string;
  description?: string;
  format?: BookFormat;
  coverUrl: string;
  available: boolean;
  sortOrder: number;
}

export interface DisplayBookPage {
  items: DisplayBook[];
  nextCursor?: string;
  revision: number;
}

export interface BrowseBook {
  id: string;
  title: string;
  author: string;
  description?: string;
  format?: BookFormat;
  coverUrl: string;
  available: boolean;
  addedAt: string;
}

export interface BrowseBookPage {
  items: BrowseBook[];
  nextCursor?: string;
}

export interface CategorySummary {
  id: string;
  name: string;
  description?: string;
  bookCount: number;
  previewBooks: BrowseBook[];
  editable: boolean;
}

export type CategoryDetail = CategorySummary;

export interface CategoryList {
  items: CategorySummary[];
  editable: boolean;
}

export interface BooklistSummary {
  id: string;
  title: string;
  description?: string;
  kind: BooklistKind;
  visibility: BooklistVisibility;
  ownerDisplayName: string;
  bookCount: number;
  previewBooks: BrowseBook[];
  ownedByViewer: boolean;
  editable: boolean;
  revision: number;
  hiddenPublicBookCount: number;
  updatedAt: string;
}

export type BooklistDetail = BooklistSummary;

export interface BooklistList {
  items: BooklistSummary[];
}

export type MetadataTermKind = "LANGUAGE" | "SERIES" | "TAG" | "KNOWLEDGE";
export interface MetadataTermInput { value: string; label: string }
export interface MetadataTerm extends MetadataTermInput { id: string; kind: MetadataTermKind }

export interface BookKnowledgePoint { name: string; quote: string; locator: string }
export interface BookKnowledgeDraft {
  points: BookKnowledgePoint[];
  fingerprint: string;
  sampledSections: number;
  totalSections: number;
  providerId?: string | null;
}

export interface BookIdentifier {
  type: string;
  value: string;
}

export interface BookStatusInput {
  isRead?: boolean;
  archived?: boolean;
  publiclyVisible?: boolean;
}

export interface BookStatus {
  bookId: string;
  isRead: boolean;
  archived: boolean;
  publiclyVisible: boolean;
}

export interface BookMetadata {
  knowledgeTerms?: string[];
  knowledgeDraft?: BookKnowledgeDraft;
  authorBiography?: string;
  tableOfContents?: string;
  publiclyVisible?: boolean;
  isRead?: boolean;
  archived?: boolean;
  id: string;
  title: string;
  subtitle?: string;
  authors: string[];
  translators: string[];
  language?: string;
  publisher?: string;
  publishedDate?: string;
  isbn?: string;
  identifiers?: BookIdentifier[];
  rating?: number;
  description?: string;
  series?: string;
  seriesIndex?: number;
  tags: string[];
  // 保存具体 Thema 子代码，第一项为主要学科。
  /** Specific Thema child codes; the first one is the primary subject. */
  subjectCodes?: string[];
  coverCacheKey?: string;
  coverUrl?: string;
  sources: Record<string, MetadataSource>;
}

/** Public bibliographic fields; storage identifiers and user reading data are excluded. */
export type PublicBookMetadata = Omit<BookMetadata, "coverCacheKey" | "publiclyVisible" | "knowledgeDraft" | "isRead" | "archived">;

export interface BookMetadataDraft {
  knowledgeTerms?: string[];
  knowledgeDraft?: BookKnowledgeDraft;
  authorBiography?: string;
  tableOfContents?: string;
  subjectCodes?: string[];
  publiclyVisible?: boolean;
  title: string;
  subtitle?: string;
  authors: string[];
  translators: string[];
  language?: string;
  publisher?: string;
  publishedDate?: string;
  isbn?: string;
  identifiers?: BookIdentifier[];
  rating?: number;
  description?: string;
  series?: string;
  seriesIndex?: number;
  tags: string[];
  pageCount?: number;
  wordCount?: number;
  sources: Record<string, MetadataSource>;
  targetPath: string;
}

export interface MetadataCandidate {
  id: string;
  provider: MetadataSource;
  providerLabel?: string;
  title?: string;
  subtitle?: string;
  authors?: string[];
  publisher?: string;
  publishedDate?: string;
  isbn?: string;
  description?: string;
  tags?: string[];
  coverUrl?: string;
  confidence?: number;
  matchReason?: string;
  requiresReview?: boolean;
  edition?: string;
  language?: string;
  sourceUrl?: string;
}

export interface AiProviderInfo {
  id: string;
  label: string;
  type: "OPENAI_COMPATIBLE" | "ANTHROPIC" | "GEMINI";
  enabled: boolean;
  configured: boolean;
  available: boolean;
  model: string;
}

export interface AiProviderSetting {
  id: string;
  label: string;
  type: "OPENAI_COMPATIBLE" | "ANTHROPIC" | "GEMINI";
  enabled: boolean;
  baseUrl: string;
  model: string;
  configured: boolean;
  available: boolean;
  apiKeyConfigured: boolean;
  updatedAt?: string;
}

export interface AiSettings {
  enabled: boolean;
  autoMatch: boolean;
  maxCandidates: number;
  timeoutSeconds: number;
  providers: AiProviderSetting[];
  updatedAt?: string;
}

export interface AiServiceAvailability {
  enabled: boolean;
  hasConfiguredProvider: boolean;
  hasEnabledProvider: boolean;
}

export interface AiSettingsInput {
  enabled: boolean;
  autoMatch: boolean;
  maxCandidates: number;
  timeoutSeconds: number;
  providers: AiProviderSettingInput[];
}

export type MetadataProviderId = "OPEN_LIBRARY" | "WIKIDATA";
export interface MetadataProviderSetting {
  id: MetadataProviderId;
  label: string;
  enabled: boolean;
  available: boolean;
  description: string;
  homepage: string;
}
export interface MetadataProviderSettings { providers: MetadataProviderSetting[] }
export interface MetadataProviderSettingsInput { providers: { id: MetadataProviderId; enabled: boolean }[] }

export interface AiProviderSettingInput {
  id: string;
  label: string;
  type: AiProviderSetting["type"];
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey?: string;
  clearApiKey: boolean;
}

export interface AiProviderModelOption {
  id: string;
  label: string;
}

export interface AiProviderModelsResult {
  models: AiProviderModelOption[];
  source: string;
}

export interface BookUpload {
  id: string;
  libraryRootId: string;
  libraryRootName: string;
  originalFilename: string;
  format: BookFormat;
  declaredSizeBytes: number;
  receivedBytes: number;
  fingerprint?: string;
  status: BookUploadStatus;
  encrypted: boolean;
  drmProtected: boolean;
  digitallySigned: boolean;
  detectedMetadata?: BookMetadataDraft;
  draftMetadata?: BookMetadataDraft;
  metadataCandidates: MetadataCandidate[];
  coverUrl?: string;
  selectedCoverSource?: CoverSource;
  duplicateBookId?: string;
  similarBookIds: string[];
  targetPath?: string;
  errorCode?: string;
  errorDetail?: string;
  committedBookId?: string;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface FileConflict {
  code:
    | "TARGET_EXISTS"
    | "SOURCE_CHANGED"
    | "ROOT_READ_ONLY"
    | "INSUFFICIENT_SPACE"
    | "ACTIVE_LEASE"
    | "WRITEBACK_PROTECTED"
    | "ROOT_OFFLINE"
    | "BOOK_FILE_UNAVAILABLE"
    | "VERSION_CHANGED"
    | "VERSION_UNAVAILABLE"
    | (string & {});
  message: string;
  path?: string;
}

export interface FileOperationPreview {
  previewToken: string;
  type: FileOperationType;
  sourcePath: string;
  targetPath?: string;
  requiredBytes: number;
  expectedFingerprint: string;
  expiresAt: string;
  conflicts: FileConflict[];
  warnings: string[];
}

export interface FileOperation {
  id: string;
  type: FileOperationType;
  status: FileOperationStatus;
  sourcePath: string;
  targetPath?: string;
  createdAt: string;
  stage?: string;
  errorCode?: string | null;
  errorDetail?: string | null;
}

export type FileTaskHistoryStatus = FileOperationStatus | BookUploadStatus;
export interface FileTaskHistoryItem {
  id: string;
  type: "FILE_OPERATION" | "BOOK_UPLOAD";
  action: FileOperationType | null;
  status: FileTaskHistoryStatus;
  title: string;
  originalFilename: string | null;
  createdAt: string;
  updatedAt: string;
  stage?: string | null;
}
export interface FileTaskHistoryPage { items: FileTaskHistoryItem[]; total: number }

export interface RecycleBinEntry {
  id: string;
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  format: BookFormat;
  coverUrl: string;
  originalPath: string;
  trashPath: string;
  sizeBytes: number;
  deletedBy: string;
  deletedAt: string;
  expiresAt: string;
  fingerprint: string;
}

export interface Annotation {
  id: string;
  bookId: string;
  bookTitle?: string;
  bookAuthor?: string;
  type: AnnotationType;
  quote?: string;
  note?: string;
  locator?: string;
  style: AnnotationStyle;
  color?: AnnotationColor;
  createdAt: string;
  updatedAt?: string;
}

export interface AnnotationBookSummary {
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  coverUrl: string;
  annotationCount: number;
  noteCount: number;
  highlightCount: number;
  underlineCount: number;
  boldCount: number;
  latestAt: string;
}

export interface AnnotationBookPage {
  items: AnnotationBookSummary[];
  nextCursor?: string;
}

export interface ReadingPosition {
  bookId: string;
  locator: string;
  progress: number;
  deviceId?: string;
  updatedAt?: string;
}

export interface ReadingOverview {
  today: string;
  featuredBook: Book | null;
  recentReading: { book: Book; position: ReadingPosition }[];
  stats: WeeklyReadingStats;
}

export interface DailyReadingTime {
  date: string;
  seconds: number;
}

export interface WeeklyReadingStats {
  weekStart: string;
  weekEnd: string;
  totalSeconds: number;
  previousWeekSeconds: number;
  days: DailyReadingTime[];
}

export interface ContentStorageArea {
  kind: "ARTICLES" | "VAULT";
  lastScanAt?: string | null;
  canRead: boolean;
  canWrite: boolean;
  freeBytes?: number | null;
}

export interface LibraryRoot {
  id: string;
  name: string;
  configuredPath: string;
  canonicalPath?: string | null;
  status: "ONLINE" | "READ_ONLY" | "OFFLINE";
  canRead: boolean;
  canWrite: boolean;
  canAtomicMove: boolean;
  canStage: boolean;
  freeBytes?: number | null;
  lastCapabilityCheckAt?: string | null;
  lastScanAt?: string | null;
}

export interface BookKnowledge {
  bookId: string;
  status: 'GENERATING' | 'READY' | 'FAILED';
  providerId: string | null;
  sampledSections: number;
  totalSections: number;
  generatedAt: string | null;
  points: { name: string; quote: string; locator: string }[];
}

export type UpdateChannel = "STABLE" | "PRERELEASE";

export type UpdateCheckStatus =
  | "IDLE"
  | "UP_TO_DATE"
  | "UPDATE_AVAILABLE"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "UNAVAILABLE"
  | "INVALID_RESPONSE";

export type UpgradeStrategy = "DOCKER_SOCKET" | "LOCAL_COMMAND" | "SIMULATED" | "RESTRICTED";

export type UpgradeJobStatus =
  | "PENDING"
  | "CHECKING"
  | "PULLING"
  | "APPLYING"
  | "RESTARTING"
  | "SUCCEEDED"
  | "FAILED"
  | "BLOCKED";

export interface ManualUpgradeStep {
  title: string;
  description: string;
  command: string;
}

export interface UpgradeCapability {
  supported: boolean;
  mode: string;
  runtime: string;
  reasonCode: string | null;
  reasonMessage: string | null;
  manualSteps: ManualUpgradeStep[];
}

export interface UpdateSettingsView {
  autoCheckEnabled: boolean;
  channel: UpdateChannel;
  checkIntervalHours: number;
}

export interface CheckStateView {
  status: UpdateCheckStatus;
  lastCheckedAt: string | null;
  errorCode: string | null;
  errorDetail: string | null;
  rateLimitResetAt: string | null;
}

export interface ReleaseSummaryView {
  tagName: string;
  version: string;
  name: string | null;
  body: string | null;
  htmlUrl: string | null;
  prerelease: boolean;
  publishedAt: string | null;
}

export interface UpgradeJobView {
  id: string;
  targetTag: string;
  targetVersion: string;
  fromVersion: string;
  channel: UpdateChannel;
  strategy: UpgradeStrategy;
  status: UpgradeJobStatus;
  stage: string;
  progressPercent: number;
  message: string | null;
  errorCode: string | null;
  errorDetail: string | null;
  manualSteps: ManualUpgradeStep[];
  requestedBy: string | null;
  startedAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface SystemUpdateStatusView {
  currentVersion: string;
  settings: UpdateSettingsView;
  checkState: CheckStateView;
  updateAvailable: boolean;
  latestRelease: ReleaseSummaryView | null;
  dismissedTag: string | null;
  upgradeCapability: UpgradeCapability;
  activeUpgrade: UpgradeJobView | null;
  latestUpgrade: UpgradeJobView | null;
}

export interface CurrentUpgradeJobResponse {
  job: UpgradeJobView | null;
}

export interface SystemUpdateSettingsInput {
  autoCheckEnabled?: boolean;
  channel?: UpdateChannel;
  checkIntervalHours?: number;
}

export interface DismissSystemUpdateInput {
  tagName: string;
}

export interface TriggerSystemUpgradeInput {
  targetTag?: string;
}

export interface LoginTwoFactorPolicy {
  enabled: boolean;
  configured: boolean;
  revision: number;
}

export interface RecoveryOptions {
  mailEnabled: boolean;
  twoFactorConfigured: boolean;
}

export interface TwoFactorRecoveryResetInput {
  username: string;
  code: string;
  recovery: boolean;
  newPassword: string;
}

export interface TwoFactorLoginChallenge {
  requiresTwoFactor: true;
  bound: boolean;
  enrollmentRequired: boolean;
}

export type LoginResult = SessionUser | TwoFactorLoginChallenge;

export interface TwoFactorEnrollment {
  id: string;
  secret: string;
  uri: string;
  expiresAt: number;
}

export interface LoginTwoFactorConfirmResponse {
  recoveryCodes: string[];
  user: SessionUser;
}

export function isTwoFactorLoginChallenge(value: LoginResult): value is TwoFactorLoginChallenge {
  return "requiresTwoFactor" in value && value.requiresTwoFactor === true;
}
