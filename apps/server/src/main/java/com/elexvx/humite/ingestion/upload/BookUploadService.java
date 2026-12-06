package com.elexvx.humite.ingestion.upload;

import static com.elexvx.humite.ingestion.upload.BookUploadModels.*;

import com.elexvx.humite.ai.AiMetadataService;
import com.elexvx.humite.ai.AiSettingsService;
import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookIdentifier;
import com.elexvx.humite.catalog.DisplayCatalogService;
import com.elexvx.humite.catalog.knowledge.KnowledgeDraft;
import com.elexvx.humite.catalog.knowledge.KnowledgeDraftService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.filemanagement.FileFingerprints;
import com.elexvx.humite.filemanagement.FileInspector;
import com.elexvx.humite.filemanagement.PathPolicy;
import com.elexvx.humite.filemanagement.infrastructure.BookTextSampler;
import com.elexvx.humite.ingestion.CatalogIngestionRepository;
import com.elexvx.humite.ingestion.CatalogIngestionRepository.DuplicateFingerprintException;
import com.elexvx.humite.ingestion.UploadedBookIngestionService;
import com.elexvx.humite.ingestion.ExtractedBook;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.UserRepository;
import tools.jackson.databind.ObjectMapper;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.FileStore;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.Principal;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.zip.ZipException;
import javax.imageio.ImageIO;
import javax.imageio.stream.ImageInputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

// 协调暂存、校对和确认入库；文件落位与数据库提交之间依靠显式补偿，非单一事务。
// Coordinates staging, review and ingestion; filesystem placement and database commits use explicit compensation, not one transaction.
@Service
public class BookUploadService {
    private static final Logger log = LoggerFactory.getLogger(BookUploadService.class);
    private static final Set<String> METADATA_SOURCE_FIELDS = Set.of("title", "subtitle", "authors", "translators",
            "language", "publisher", "publishedDate", "isbn", "identifiers", "rating", "description", "authorBiography",
            "tableOfContents", "subjectCodes", "series", "seriesIndex", "tags");

    private final BookUploadRepository uploads;
    private final BookUploadProcessor processor;
    private final MetadataEnrichmentService enrichment;
    private final AiMetadataService ai;
    private final AiSettingsService aiSettings;
    private final LibraryRootRepository roots;
    private final CatalogIngestionRepository catalog;
    private final DisplayCatalogService displayCatalog;
    private final UserRepository users;
    private final FileInspector inspector;
    private final FileFingerprints fingerprints;
    private final PathPolicy paths;
    private final HumiteProperties properties;
    private final AuditService audit;
    private final ObjectMapper json;
    private final KnowledgeDraftService knowledgeDrafts;
    private final UploadedBookIngestionService uploadedBooks;
    private final HumiteMessages messages;
    private PlatformTransactionManager transactionManager;

    public BookUploadService(BookUploadRepository uploads, BookUploadProcessor processor,
                             MetadataEnrichmentService enrichment, AiMetadataService ai, AiSettingsService aiSettings, LibraryRootRepository roots,
                             CatalogIngestionRepository catalog, UserRepository users, FileInspector inspector,
                             FileFingerprints fingerprints, PathPolicy paths, HumiteProperties properties,
                             AuditService audit, ObjectMapper json, DisplayCatalogService displayCatalog,
                             KnowledgeDraftService knowledgeDrafts, UploadedBookIngestionService uploadedBooks) {
        this(uploads, processor, enrichment, ai, aiSettings, roots, catalog, users, inspector, fingerprints, paths,
                properties, audit, json, displayCatalog, knowledgeDrafts, uploadedBooks, null, null);
    }

    @Autowired
    public BookUploadService(BookUploadRepository uploads, BookUploadProcessor processor,
                             MetadataEnrichmentService enrichment, AiMetadataService ai, AiSettingsService aiSettings, LibraryRootRepository roots,
                             CatalogIngestionRepository catalog, UserRepository users, FileInspector inspector,
                             FileFingerprints fingerprints, PathPolicy paths, HumiteProperties properties,
                             AuditService audit, ObjectMapper json, DisplayCatalogService displayCatalog,
                             KnowledgeDraftService knowledgeDrafts, UploadedBookIngestionService uploadedBooks,
                             ObjectProvider<HumiteMessages> messagesProvider) {
        this(uploads, processor, enrichment, ai, aiSettings, roots, catalog, users, inspector, fingerprints, paths,
                properties, audit, json, displayCatalog, knowledgeDrafts, uploadedBooks, null,
                messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    public BookUploadService(BookUploadRepository uploads, BookUploadProcessor processor,
                             MetadataEnrichmentService enrichment, AiMetadataService ai, AiSettingsService aiSettings, LibraryRootRepository roots,
                             CatalogIngestionRepository catalog, UserRepository users, FileInspector inspector,
                             FileFingerprints fingerprints, PathPolicy paths, HumiteProperties properties,
                             AuditService audit, ObjectMapper json, DisplayCatalogService displayCatalog) {
        this(uploads, processor, enrichment, ai, aiSettings, roots, catalog, users, inspector, fingerprints, paths,
                properties, audit, json, displayCatalog, null, null, null, null);
    }

    BookUploadService(BookUploadRepository uploads, BookUploadProcessor processor,
                      MetadataEnrichmentService enrichment, AiMetadataService ai, AiSettingsService aiSettings, LibraryRootRepository roots,
                      CatalogIngestionRepository catalog, UserRepository users, FileInspector inspector,
                      FileFingerprints fingerprints, PathPolicy paths, HumiteProperties properties,
                      AuditService audit, ObjectMapper json, DisplayCatalogService displayCatalog,
                      KnowledgeDraftService knowledgeDrafts, UploadedBookIngestionService uploadedBooks,
                      PlatformTransactionManager transactionManager) {
        this(uploads, processor, enrichment, ai, aiSettings, roots, catalog, users, inspector, fingerprints, paths,
                properties, audit, json, displayCatalog, knowledgeDrafts, uploadedBooks, transactionManager, null);
    }

    BookUploadService(BookUploadRepository uploads, BookUploadProcessor processor,
                      MetadataEnrichmentService enrichment, AiMetadataService ai, AiSettingsService aiSettings, LibraryRootRepository roots,
                      CatalogIngestionRepository catalog, UserRepository users, FileInspector inspector,
                      FileFingerprints fingerprints, PathPolicy paths, HumiteProperties properties,
                      AuditService audit, ObjectMapper json, DisplayCatalogService displayCatalog,
                      KnowledgeDraftService knowledgeDrafts, UploadedBookIngestionService uploadedBooks,
                      PlatformTransactionManager transactionManager, HumiteMessages messages) {
        this.uploads = uploads;
        this.processor = processor;
        this.enrichment = enrichment;
        this.ai = ai;
        this.aiSettings = aiSettings;
        this.roots = roots;
        this.catalog = catalog;
        this.displayCatalog = displayCatalog;
        this.users = users;
        this.inspector = inspector;
        this.fingerprints = fingerprints;
        this.paths = paths;
        this.properties = properties;
        this.audit = audit;
        this.json = json;
        this.knowledgeDrafts = knowledgeDrafts;
        this.uploadedBooks = uploadedBooks;
        this.transactionManager = transactionManager;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    @Autowired(required = false)
    void setTransactionManager(PlatformTransactionManager transactionManager) {
        this.transactionManager = transactionManager;
    }

    public BookUpload create(UUID rootId, String filename, long size, Principal principal) {
        UUID actor = actor(principal);
        LibraryRoot root = writableRoot(rootId, size);
        BookFormat format = format(filename);
        if (size <= 0 || size > properties.upload().maxFileSize()) {
            throw ApiException.localized(HttpStatus.PAYLOAD_TOO_LARGE, "UPLOAD_SIZE_LIMIT", "error.upload.size_limit");
        }
        UUID id = UUID.randomUUID();
        String staging = ".humite-staging/uploads/" + id + "/book.part";
        return uploads.create(id, actor, root.id(), basename(filename), staging, format, size,
                OffsetDateTime.now().plus(properties.upload().retention())).view();
    }

    // 逐块写入并计算哈希，完成长度校验后交给异步解析；此时尚未正式入库。
    // Streams bytes and hashes them, then starts asynchronous parsing after length checks; this is not catalog commit.
    public BookUpload receive(UUID id, long contentLength, InputStream input, Principal principal) {
        UUID actor = actor(principal);
        var upload = owned(id, actor);
        if (upload.status() != BookUploadStatus.RECEIVING) {
            throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_cannot_receive");
        }
        if (contentLength != upload.declaredSizeBytes()) {
            throw ApiException.localizedBadRequest("UPLOAD_LENGTH_MISMATCH", "error.upload.length_mismatch");
        }
        LibraryRoot root = writableRoot(upload.libraryRootId(), contentLength);
        Path rootPath = rootPath(root);
        Path target = internalTarget(rootPath, upload.stagingPath());
        boolean claimed = false;
        boolean targetCreated = false;
        boolean receiveRecorded = false;
        try {
            if (!uploads.claimReceiving(id, actor)) {
                throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_already_receiving");
            }
            claimed = true;
            ensureInternalDirectory(rootPath, target.getParent());
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long written = 0;
            long nextLeaseRefreshAt = 16L * 1024 * 1024;
            byte[] buffer = new byte[1024 * 1024];
            try (FileChannel channel = FileChannel.open(target, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                targetCreated = true;
                int read;
                while ((read = input.read(buffer)) >= 0) {
                    if (read == 0) continue;
                    written += read;
                    if (written > upload.declaredSizeBytes() || written > properties.upload().maxFileSize()) {
                        throw new IllegalArgumentException(messages.get("error.upload.exceeds_declared_size"));
                    }
                    digest.update(buffer, 0, read);
                    ByteBuffer bytes = ByteBuffer.wrap(buffer, 0, read);
                    while (bytes.hasRemaining()) channel.write(bytes);
                    if (written >= nextLeaseRefreshAt) {
                        if (!uploads.renewReceivingClaim(id, actor)) {
                            throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_lease_expired");
                        }
                        nextLeaseRefreshAt = written + 16L * 1024 * 1024;
                    }
                }
                channel.force(true);
            }
            if (written != upload.declaredSizeBytes()) {
                throw new IllegalArgumentException(messages.get("error.upload.incomplete"));
            }
            String fingerprint = "sha256:" + HexFormat.of().formatHex(digest.digest());
            if (!uploads.receivedClaimed(id, written, fingerprint)) {
                throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_changed_list");
            }
            receiveRecorded = true;
            UUID existingBook = catalog.duplicateBookId(fingerprint);
            if (existingBook != null) uploads.duplicate(id, existingBook);
            var received = owned(id, actor);
            if (received.status() == BookUploadStatus.DUPLICATE) {
                deleteQuietly(target);
                targetCreated = false;
                return received.view();
            }
            processor.process(id);
            audit.record(actor, "BOOK_UPLOAD_RECEIVED", "BOOK_UPLOAD", id.toString(), upload.originalFilename(), upload.stagingPath(),
                    null, fingerprint, "SUCCEEDED", "{\"sizeBytes\":" + written + "}");
            return owned(id, actor).view();
        } catch (ApiException exception) {
            if (claimed && !receiveRecorded) {
                if (targetCreated) deleteQuietly(target);
                uploads.failedReceiving(id, "UPLOAD_FAILED", safeMessage(exception));
            }
            throw exception;
        } catch (Exception exception) {
            if (claimed && !receiveRecorded) {
                if (targetCreated) deleteQuietly(target);
                uploads.failedReceiving(id, "UPLOAD_FAILED", safeMessage(exception));
            }
            throw new ApiException(HttpStatus.BAD_REQUEST, "UPLOAD_FAILED", safeMessage(exception));
        }
    }

    public List<BookUpload> list(Principal principal) {
        UUID actor = actor(principal);
        return uploads.listOwned(actor).stream().map(BookUploadModels.UploadEntity::view).toList();
    }

    public BookUpload get(UUID id, Principal principal) {
        return owned(id, actor(principal)).view();
    }

    public BookUpload updateDraft(UUID id, MetadataDraft requested, Principal principal) {
        UUID actor = actor(principal);
        var upload = requireReady(owned(id, actor));
        if (requested == null) throw ApiException.localizedBadRequest("INVALID_METADATA", "error.upload.invalid_metadata");
        String target = paths.normalizeRelative(requested.targetPath());
        validateExtension(target, upload.format());
        if (requested.title() != null && !requested.title().isBlank()) {
            target = com.elexvx.humite.filemanagement.BookTitleFilename.inDirectory(target, requested.title(), upload.format(), paths);
        }
        List<BookIdentifier> normalizedIdentifiers = requested.identifiers() != null
                ? BookIdentifier.normalize(requested.identifiers())
                : BookIdentifier.deriveFromIsbn(blank(requested.isbn()));
        String effectiveIsbn = requested.identifiers() != null
                ? BookIdentifier.extractIsbn(normalizedIdentifiers)
                : blank(requested.isbn());
        Integer normalizedRating = BookIdentifier.normalizeRating(requested.rating());
        MetadataDraft sanitized = new MetadataDraft(draftTitle(requested.title()), blank(requested.subtitle()), clean(requested.authors()),
                clean(requested.translators()), blank(requested.language()), blank(requested.publisher()), blank(requested.publishedDate()),
                effectiveIsbn, normalizedIdentifiers, normalizedRating, blank(requested.description()), blank(requested.series()),
                requested.seriesIndex(), clean(requested.tags()), upload.draftMetadata().pageCount(), upload.draftMetadata().wordCount(),
                requested.sources(), target, requested.publiclyVisible(), com.elexvx.humite.catalog.ThemaSubjects.validate(requested.subjectCodes()),
                blank(requested.authorBiography()), blank(requested.tableOfContents()),
                requested.knowledgeDraft() == null ? upload.draftMetadata().knowledgeDraft() : requested.knowledgeDraft(),
                validateKnowledgeTerms(requested.knowledgeTerms() == null
                        ? upload.draftMetadata().knowledgeTerms() : requested.knowledgeTerms()));
        validateDraftSafety(sanitized, upload.format());
        if (sanitized.knowledgeDraft() != null) {
            if (knowledgeDrafts == null) throw new IllegalStateException(messages.get("error.upload.knowledge_draft_unconfigured"));
            BookTextSampler.Sample knowledgeSample = sanitized.knowledgeDraft().points() == null
                    || sanitized.knowledgeDraft().points().isEmpty() ? null : sampleUploadTextForDraft(id, principal);
            knowledgeDrafts.validateUpload(sanitized.knowledgeDraft(), upload.fingerprint(), knowledgeSample);
        }
        Map<String, MetadataSource> sources = new HashMap<>(upload.draftMetadata().sources());
        markChanges(sources, upload.draftMetadata(), sanitized, requested.sources(), upload.metadataCandidates());
        MetadataDraft normalized = new MetadataDraft(sanitized.title(), sanitized.subtitle(), sanitized.authors(),
                sanitized.translators(), sanitized.language(), sanitized.publisher(), sanitized.publishedDate(), sanitized.isbn(),
                sanitized.identifiers(), sanitized.rating(), sanitized.description(), sanitized.series(), sanitized.seriesIndex(),
                sanitized.tags(), sanitized.pageCount(), sanitized.wordCount(), sources, sanitized.targetPath(),
                sanitized.publiclyVisible(), sanitized.subjectCodes(), sanitized.authorBiography(), sanitized.tableOfContents(),
                sanitized.knowledgeDraft(), sanitized.knowledgeTerms());
        if (!uploads.updateDraft(id, normalized)) {
            throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_committing_no_edit");
        }
        audit.record(actor, "BOOK_UPLOAD_METADATA_EDITED", "BOOK_UPLOAD", id.toString(), upload.originalFilename(), target,
                upload.fingerprint(), upload.fingerprint(), "SUCCEEDED", "{}");
        return owned(id, actor).view();
    }

    // 补全失败恢复可校对状态，保留本地识别结果供用户继续处理。
    // Enrichment failure restores the reviewable state so local extraction remains usable.
    public BookUpload enrich(UUID id, Principal principal) {
        UUID actor = actor(principal);
        var upload = requireReady(owned(id, actor));
        if (!uploads.processing(id, BookUploadStatus.ENRICHING)) {
            throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_changed_draft");
        }
        try {
            var result = enrichment.enrich(upload.draftMetadata(), aiSettings.effective().enabled(), null, false);
            uploads.ready(id, upload.encrypted(), upload.drmProtected(), upload.digitallySigned(), upload.detectedMetadata(),
                    namedDraft(result.draft(), upload.format()).withPubliclyVisible(upload.draftMetadata().publiclyVisible()), result.candidates(), upload.coverCacheKey(), upload.selectedCoverSource(),
                    upload.similarBookIds().toArray(UUID[]::new));
        } catch (Exception exception) {
            uploads.resetReady(id, "ENRICHMENT_FAILED", messages.get("error.upload.enrichment_failed"));
        }
        return owned(id, actor).view();
    }

    public BookUpload aiMatch(UUID id, String providerId, Principal principal) {
        UUID actor = actor(principal);
        var upload = requireReady(owned(id, actor));
        if (!ai.hasAvailableProvider(providerId)) {
            throw ApiException.localizedConflict("AI_PROVIDER_UNAVAILABLE", "error.upload.ai_provider_unavailable");
        }
        if (!uploads.processing(id, BookUploadStatus.ENRICHING)) {
            throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_changed_draft");
        }
        try {
            var result = enrichment.enrich(upload.draftMetadata(), true, providerId, true);
            uploads.ready(id, upload.encrypted(), upload.drmProtected(), upload.digitallySigned(), upload.detectedMetadata(),
                    namedDraft(result.draft(), upload.format()).withPubliclyVisible(upload.draftMetadata().publiclyVisible()), result.candidates(), upload.coverCacheKey(), upload.selectedCoverSource(),
                    upload.similarBookIds().toArray(UUID[]::new));
            audit.record(actor, "BOOK_UPLOAD_AI_MATCHED", "BOOK_UPLOAD", id.toString(), upload.originalFilename(), null,
                    upload.fingerprint(), upload.fingerprint(), "SUCCEEDED", "{\"providerId\":\"" + safeAudit(providerId) + "\"}");
        } catch (Exception exception) {
            uploads.resetReady(id, "AI_MATCH_FAILED", messages.get("error.upload.ai_match_failed"));
        }
        return owned(id, actor).view();
    }

    /** Searches for book editions and persists review candidates without changing the draft. */
    public BookUpload match(UUID id, boolean refresh, String providerId, Principal principal) {
        UUID actor = actor(principal);
        requireReady(owned(id, actor));
        if (!uploads.processing(id, BookUploadStatus.ENRICHING)) {
            throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_changed_draft");
        }
        try {
            // Read after the state CAS: this is the latest owned draft and can no longer be edited while matching.
            var latest = owned(id, actor);
            var result = enrichment.match(latest.draftMetadata(), providerId, refresh);
            if (result.candidates().isEmpty()) {
                String detail = result.errorDetail() == null
                        ? messages.get("error.upload.match_no_results") : result.errorDetail();
                uploads.resetReady(id, "MATCH_NO_RESULTS", detail);
                audit.record(actor, "BOOK_UPLOAD_MATCHED", "BOOK_UPLOAD", id.toString(), latest.originalFilename(), null,
                        latest.fingerprint(), latest.fingerprint(), "FAILED", "{}");
                return owned(id, actor).view();
            }
            String errorCode = result.errorDetail() == null ? null : "MATCH_PARTIAL";
            if (!uploads.matchCompleted(id, result.candidates(), errorCode, result.errorDetail())) {
                throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_changed_draft");
            }
            audit.record(actor, "BOOK_UPLOAD_MATCHED", "BOOK_UPLOAD", id.toString(), latest.originalFilename(), null,
                    latest.fingerprint(), latest.fingerprint(), errorCode == null ? "SUCCEEDED" : "PARTIAL",
                    "{\"refresh\":" + refresh + ",\"providerId\":\"" + safeAudit(providerId) + "\"}");
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            uploads.resetReady(id, "MATCH_FAILED", messages.get("error.upload.match_failed", safeMessage(exception)));
            audit.record(actor, "BOOK_UPLOAD_MATCHED", "BOOK_UPLOAD", id.toString(), null, null,
                    null, null, "FAILED", "{}");
        }
        return owned(id, actor).view();
    }

    /** Reads a bounded sample from this manager's still-active upload draft without changing the staged file. */
    public BookTextSampler.Sample sampleText(UUID id, Principal principal) throws Exception {
        var source = requireTextSource(id, principal);
        try {
            return new BookTextSampler().sample(source.staged(), source.upload().format());
        } finally {
            requireUploadFingerprint(source.staged(), source.upload().fingerprint());
        }
    }

    /** Revalidates the current staged bytes after an external provider has analyzed the sampled text. */
    public void verifyTextSource(UUID id, Principal principal) {
        requireTextSource(id, principal);
    }

    private UploadTextSource requireTextSource(UUID id, Principal principal) {
        var manager = actorUser(principal);
        var upload = requireReady(owned(id, manager.id()));
        if (upload.expiresAt() == null || !upload.expiresAt().isAfter(OffsetDateTime.now())) {
            throw ApiException.localizedConflict("UPLOAD_EXPIRED", "error.upload.expired_for_text");
        }

        LibraryRoot root = roots.findById(upload.libraryRootId())
                .orElseThrow(() -> ApiException.localizedNotFound("LIBRARY_ROOT_NOT_FOUND", "error.upload.library_root_not_found"));
        if (root.status() == LibraryRoot.RootStatus.OFFLINE || !root.canRead()) {
            throw ApiException.localizedConflict("ROOT_OFFLINE", "error.upload.root_unreadable");
        }
        Path rootPath = rootPath(root);
        Path staged = uploadStagingFile(rootPath, upload);
        long stagedSize;
        try {
            stagedSize = Files.size(staged);
        } catch (Exception exception) {
            throw ApiException.localizedConflict("UPLOAD_FILE_MISSING", "error.upload.file_unreadable");
        }
        if (upload.receivedBytes() != upload.declaredSizeBytes() || stagedSize != upload.declaredSizeBytes()) {
            throw ApiException.localizedConflict("UPLOAD_FILE_CHANGED", "error.upload.file_size_changed");
        }
        requireUploadFingerprint(staged, upload.fingerprint());
        return new UploadTextSource(upload, staged);
    }

    private MetadataDraft namedDraft(MetadataDraft draft, BookFormat format) {
        return new MetadataDraft(draft.title(), draft.subtitle(), draft.authors(), draft.translators(), draft.language(),
                draft.publisher(), draft.publishedDate(), draft.isbn(), draft.identifiers(), draft.rating(),
                draft.description(), draft.series(), draft.seriesIndex(), draft.tags(), draft.pageCount(),
                draft.wordCount(), draft.sources(),
                com.elexvx.humite.filemanagement.BookTitleFilename.inDirectory(draft.targetPath(), draft.title(), format, paths),
                draft.publiclyVisible(), draft.subjectCodes(), draft.authorBiography(), draft.tableOfContents(),
                draft.knowledgeDraft(), draft.knowledgeTerms());
    }

    private List<String> validateKnowledgeTerms(List<String> values) {
        if (values == null) return null;
        if (values.size() > 50) {
            throw ApiException.localizedBadRequest("INVALID_METADATA_TERM_BATCH", "error.metadata_term.knowledge_limit");
        }
        var seen = new java.util.HashSet<String>();
        var result = new ArrayList<String>();
        for (String value : values) {
            String safe;
            try { safe = com.elexvx.humite.catalog.terms.MetadataTermText.clean(value,
                    com.elexvx.humite.catalog.terms.MetadataTermKind.KNOWLEDGE); }
            catch (IllegalArgumentException invalid) {
                throw ApiException.localizedBadRequest("INVALID_METADATA_TERM", "error.upload.knowledge_term_invalid");
            }
            if (seen.add(com.elexvx.humite.catalog.terms.MetadataTermText.normalizedKey(safe))) result.add(safe);
        }
        return List.copyOf(result);
    }

    public BookUpload customCover(UUID id, byte[] input, Principal principal) {
        UUID actor = actor(principal);
        var upload = requireReady(owned(id, actor));
        return saveCover(upload, normalizeCover(input), CoverSource.CUSTOM, actor);
    }

    public BookUpload selectCover(UUID id, String candidateId, Principal principal) {
        UUID actor = actor(principal);
        var upload = requireReady(owned(id, actor));
        MetadataCandidate candidate = upload.metadataCandidates().stream().filter(value -> Objects.equals(value.id(), candidateId)).findFirst()
                .orElseThrow(() -> ApiException.localizedNotFound(
                        "COVER_CANDIDATE_NOT_FOUND", "error.upload.cover_candidate_not_found"));
        if (candidate.provider() == MetadataSource.AI) {
            throw ApiException.localizedConflict("AI_COVER_NOT_VERIFIED", "error.upload.ai_cover_not_verified");
        }
        if (candidate.provider() != MetadataSource.OPEN_LIBRARY) {
            throw ApiException.localizedConflict("COVER_SOURCE_UNSUPPORTED", "error.upload.cover_source_unsupported");
        }
        try {
            byte[] bytes = enrichment.downloadCover(candidate, properties.upload().maxCoverSize());
            return saveCover(upload, normalizeCover(bytes), CoverSource.OPEN_LIBRARY, actor);
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "COVER_DOWNLOAD_FAILED", safeMessage(exception));
        }
    }

    // 幂等重放返回原结果；落位前再次检查暂存指纹、目标冲突和容量。
    // Idempotent replay returns the original result; placement rechecks staging fingerprint, destination conflicts and space.
    public BookUpload commit(UUID id, String idempotencyKey, boolean publishToDisplay, Principal principal) {
        UUID actor = actor(principal);
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > 160) {
            throw ApiException.localizedBadRequest("IDEMPOTENCY_KEY_REQUIRED", "error.upload.idempotency_key_required");
        }
        var current = owned(id, actor);
        if (current.status() == BookUploadStatus.SUCCEEDED && idempotencyKey.equals(current.idempotencyKey())) {
            // 重放上传确认不能撤销之后修改的单本书公开状态。
            // A replay must not undo a later per-book visibility change.
            return current.view();
        }
        if (current.status() == BookUploadStatus.READY_FOR_REVIEW) {
            validateCommitDraft(current.draftMetadata(), current.format());
            validateUploadKnowledgeDraft(current.view(), principal);
        }
        var upload = uploads.beginCommit(id, actor, idempotencyKey);
        if (upload.status() == BookUploadStatus.SUCCEEDED && idempotencyKey.equals(upload.idempotencyKey())) return upload.view();
        try {
            validateCommitDraft(upload.draftMetadata(), upload.format());
        } catch (ApiException invalidDraft) {
            uploads.rollbackUnstartedCommit(id, idempotencyKey);
            throw invalidDraft;
        }
        LibraryRoot root = writableRoot(upload.libraryRootId(), upload.declaredSizeBytes());
        Path rootPath = rootPath(root);
        Path staged = internalTarget(rootPath, upload.stagingPath());
        String normalizedTarget = com.elexvx.humite.filemanagement.BookTitleFilename.inDirectory(
                upload.draftMetadata().targetPath(), upload.draftMetadata().title(), upload.format(), paths);
        validateExtension(normalizedTarget, upload.format());
        Path target;
        Path selectedCover = null;
        Path assetTarget = null;
        boolean bookMoved = false;
        boolean coverMoved = false;
        UUID bookId = UUID.randomUUID();
        try {
            MetadataDraft draft = upload.draftMetadata();
            if (uploadedBooks == null && (draft.knowledgeDraft() != null || draft.knowledgeTerms() != null)) {
                throw new IllegalStateException(messages.get("error.upload.knowledge_ingestion_unconfigured"));
            }
            if (uploadedBooks != null && knowledgeDrafts == null && draft.knowledgeDraft() != null) {
                throw new IllegalStateException(messages.get("error.upload.knowledge_draft_unconfigured"));
            }
            if (!Files.isRegularFile(staged, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(staged)) {
                throw new IllegalArgumentException(messages.get("error.upload.staged_missing"));
            }
            if (!Objects.equals(fingerprints.sha256(staged), upload.fingerprint())) {
                throw new IllegalArgumentException(messages.get("error.upload.staged_fingerprint_changed"));
            }
            validateUploadKnowledgeDraft(upload.view(), staged);
            UUID duplicate = catalog.duplicateBookId(upload.fingerprint());
            if (duplicate != null) throw new DuplicateFingerprintException(duplicate);
            FileStore store = Files.getFileStore(rootPath);
            if (store.getUsableSpace() < upload.declaredSizeBytes() + 64L * 1024 * 1024) {
                throw new IllegalArgumentException(messages.get("error.upload.insufficient_space"));
            }
            target = paths.resolveTarget(rootPath, normalizedTarget);
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS) || paths.hasCaseInsensitiveConflict(target)) {
                throw new IllegalArgumentException(messages.get("error.upload.target_exists"));
            }
            ensureInternalDirectory(rootPath, target.getParent());
            Files.move(staged, target);
            bookMoved = true;

            CatalogIngestionRepository.CoverAssetInput asset = null;
            if (upload.selectedCoverStagingPath() != null) {
                selectedCover = internalTarget(rootPath, upload.selectedCoverStagingPath());
                String coverFingerprint = fingerprints.sha256(selectedCover);
                assetTarget = rootPath.resolve(".humite-assets/covers/" + bookId + "/" + coverFingerprint.replace("sha256:", "") + ".jpg").normalize();
                ensureInternalDirectory(rootPath, assetTarget.getParent());
                moveWithAtomicFallback(selectedCover, assetTarget);
                coverMoved = true;
                BufferedImage image;
                try (ImageInputStream stream = ImageIO.createImageInputStream(assetTarget.toFile())) {
                    image = readBoundedCoverImage(stream);
                }
                String coverSourceName = upload.selectedCoverSource() == null ? "CUSTOM" : upload.selectedCoverSource().name();
                asset = new CatalogIngestionRepository.CoverAssetInput(relative(rootPath, assetTarget), coverFingerprint,
                        "image/jpeg", image.getWidth(), image.getHeight(), coverSourceName);
            }

            var inspection = inspector.inspect(target, upload.format());
            var attributes = Files.readAttributes(target, java.nio.file.attribute.BasicFileAttributes.class);
            ExtractedBook metadata = new ExtractedBook(draft.title(), draft.subtitle(), draft.authors(), draft.translators(),
                    draft.description(), draft.language(), draft.publisher(), draft.publishedDate(), draft.isbn(),
                    draft.identifiers(), draft.rating(), draft.series(), draft.seriesIndex(), draft.tags(),
                    upload.coverCacheKey(), draft.pageCount(), draft.wordCount(), draft.subjectCodes(),
                    draft.authorBiography(), draft.tableOfContents());
            String sourcesJson = json.writeValueAsString(draft.sources());
            String[] overrides = draft.sources().entrySet().stream().filter(entry -> entry.getValue() == MetadataSource.MANUAL)
                    .map(Map.Entry::getKey).toArray(String[]::new);
            CatalogIngestionRepository.CoverAssetInput finalAsset = asset;
            persistCommit(() -> {
                if (uploadedBooks == null) {
                    catalog.createUploaded(bookId, actor, root.id(), normalizedTarget, normalizedTarget.toLowerCase(Locale.ROOT), upload.format(),
                            attributes, upload.fingerprint(), inspection, metadata, sourcesJson, overrides, finalAsset);
                } else {
                    uploadedBooks.createUploaded(bookId, actor, root.id(), normalizedTarget, normalizedTarget.toLowerCase(Locale.ROOT),
                            upload.format(), attributes, upload.fingerprint(), inspection, metadata, sourcesJson, overrides, finalAsset,
                            draft.knowledgeDraft(), draft.knowledgeTerms());
                }
                if (publishToDisplay) displayCatalog.publish(bookId, actor);
                uploads.succeeded(id, bookId);
                if (audit != null) {
                    audit.record(actor, "BOOK_UPLOAD_COMMITTED", "BOOK", bookId.toString(), upload.stagingPath(), normalizedTarget,
                            null, upload.fingerprint(), "SUCCEEDED", "{\"uploadId\":\"" + id + "\"}");
                }
            });
            cleanupEmpty(staged.getParent());
            return owned(id, actor).view();
        } catch (ApiException rejected) {
            compensate(staged, targetOrNull(rootPath, normalizedTarget), bookMoved, selectedCover, assetTarget, coverMoved);
            uploads.resetReady(id, "COMMIT_FAILED", safeMessage(rejected));
            throw rejected;
        } catch (DuplicateFingerprintException duplicate) {
            compensate(staged, targetOrNull(rootPath, normalizedTarget), bookMoved, selectedCover, assetTarget, coverMoved);
            uploads.duplicate(id, duplicate.bookId());
            throw ApiException.localizedConflict("DUPLICATE_BOOK", "error.upload.duplicate_book");
        } catch (Exception exception) {
            compensate(staged, targetOrNull(rootPath, normalizedTarget), bookMoved, selectedCover, assetTarget, coverMoved);
            if (isContentClaimConflict(exception)) {
                uploads.duplicate(id, catalog.duplicateBookId(upload.fingerprint()));
                throw ApiException.localizedConflict("DUPLICATE_BOOK", "error.upload.duplicate_book");
            }
            uploads.resetReady(id, "COMMIT_FAILED", safeMessage(exception));
            if (audit != null) {
                audit.record(actor, "BOOK_UPLOAD_COMMITTED", "BOOK_UPLOAD", id.toString(), upload.stagingPath(), normalizedTarget,
                        upload.fingerprint(), null, "FAILED", "{\"message\":\"commit failed\"}");
            }
            throw new ApiException(HttpStatus.CONFLICT, "UPLOAD_COMMIT_FAILED", safeMessage(exception));
        }
    }

    public void cancel(UUID id, Principal principal) {
        UUID actor = actor(principal);
        var upload = owned(id, actor);
        boolean cancellationClaimed = uploads.cancelOwnedIfCancellable(id, actor);
        if (!cancellationClaimed && upload.status() != BookUploadStatus.CANCELLED) {
            throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_cannot_cancel");
        }
        // A repeated DELETE retries incomplete filesystem cleanup without changing state or adding a second audit event.
        deleteUploadFilesForCancellation(upload);
        if (cancellationClaimed) {
            audit.record(actor, "BOOK_UPLOAD_CANCELLED", "BOOK_UPLOAD", id.toString(), upload.originalFilename(), null,
                    upload.fingerprint(), null, "SUCCEEDED", "{}");
        }
    }

    public CoverLocation cover(UUID id, Principal principal) {
        var upload = owned(id, actor(principal));
        LibraryRoot root = roots.findById(upload.libraryRootId())
                .orElseThrow(() -> ApiException.localizedNotFound("LIBRARY_ROOT_NOT_FOUND", "error.upload.library_root_not_found"));
        Path rootPath = rootPath(root);
        String relative = upload.selectedCoverStagingPath() != null ? upload.selectedCoverStagingPath() : upload.coverCacheKey();
        if (relative == null) throw ApiException.localizedNotFound("COVER_NOT_FOUND", "error.cover.not_generated");
        Path file = com.elexvx.humite.filemanagement.InternalPaths.startsWith(relative, ".humite-staging/")
                ? internalTarget(rootPath, relative) : rootPath.resolve(relative).normalize();
        if (!file.startsWith(rootPath) || Files.isSymbolicLink(file) || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
            throw ApiException.localizedNotFound("COVER_NOT_FOUND", "error.upload.cover_not_found");
        }
        return new CoverLocation(file, "image/jpeg");
    }

    @Scheduled(fixedDelayString = "1h", initialDelayString = "10m")
    public void cleanupExpired() {
        for (var upload : uploads.expired()) {
            if (uploads.expired(upload.id())) deleteUploadFiles(upload);
        }
    }

    private BookUpload saveCover(BookUploadModels.UploadEntity upload, byte[] jpeg, CoverSource source, UUID actor) {
        LibraryRoot root = writableRoot(upload.libraryRootId(), jpeg.length);
        Path rootPath = rootPath(root);
        String relative = ".humite-staging/uploads/" + upload.id() + "/cover.jpg";
        Path target = internalTarget(rootPath, relative);
        try {
            ensureInternalDirectory(rootPath, target.getParent());
            try (FileChannel channel = FileChannel.open(target, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE)) {
                channel.write(ByteBuffer.wrap(jpeg));
                channel.force(true);
            }
            uploads.selectCover(upload.id(), source, relative);
            audit.record(actor, "BOOK_UPLOAD_COVER_SELECTED", "BOOK_UPLOAD", upload.id().toString(), upload.originalFilename(), relative,
                    upload.fingerprint(), fingerprints.sha256(target), "SUCCEEDED", "{\"source\":\"" + source + "\"}");
            return owned(upload.id(), actor).view();
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "COVER_SAVE_FAILED", safeMessage(exception));
        }
    }

    private byte[] normalizeCover(byte[] bytes) {
        if (bytes == null || bytes.length == 0 || bytes.length > properties.upload().maxCoverSize()) {
            throw ApiException.localized(HttpStatus.PAYLOAD_TOO_LARGE, "COVER_SIZE_LIMIT", "error.cover.size_limit");
        }
        try (ImageInputStream stream = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            BufferedImage source = readBoundedCoverImage(stream);
            double targetRatio = 2.0 / 3.0;
            int cropWidth = source.getWidth();
            int cropHeight = source.getHeight();
            if ((double) cropWidth / cropHeight > targetRatio) cropWidth = (int) Math.round(cropHeight * targetRatio);
            else cropHeight = (int) Math.round(cropWidth / targetRatio);
            int x = (source.getWidth() - cropWidth) / 2;
            int y = (source.getHeight() - cropHeight) / 2;
            BufferedImage target = new BufferedImage(800, 1200, BufferedImage.TYPE_INT_RGB);
            Graphics2D graphics = target.createGraphics();
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            graphics.drawImage(source, 0, 0, 800, 1200, x, y, x + cropWidth, y + cropHeight, null);
            graphics.dispose();
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            ImageIO.write(target, "JPEG", output);
            return output.toByteArray();
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "INVALID_COVER", safeMessage(exception));
        }
    }

    private BufferedImage readBoundedCoverImage(ImageInputStream stream) throws IOException {
        if (stream == null) throw new IllegalArgumentException(messages.get("error.cover.unsupported_or_too_large"));
        var readers = ImageIO.getImageReaders(stream);
        if (!readers.hasNext()) throw new IllegalArgumentException(messages.get("error.cover.unsupported_or_too_large"));
        var reader = readers.next();
        try {
            reader.setInput(stream);
            int width = reader.getWidth(0);
            int height = reader.getHeight(0);
            if (width <= 0 || height <= 0 || width > 12_000 || height > 12_000
                    || (long) width * height > 80_000_000L) {
                throw new IllegalArgumentException(messages.get("error.cover.unsupported_or_too_large"));
            }
            BufferedImage image = reader.read(0);
            if (image == null) throw new IllegalArgumentException(messages.get("error.cover.unsupported_or_too_large"));
            return image;
        } finally {
            reader.dispose();
        }
    }

    private void persistCommit(Runnable action) {
        if (transactionManager != null) {
            new TransactionTemplate(transactionManager).executeWithoutResult(status -> action.run());
            return;
        }
        action.run();
    }

    private void validateDraftSafety(MetadataDraft draft, BookFormat format) {
        if (draft == null) throw ApiException.localizedBadRequest("INVALID_METADATA", "error.upload.invalid_metadata");
        validateLength(draft.title(), 500);
        validateLength(draft.subtitle(), 500);
        validateLength(draft.language(), 1024);
        validateLength(draft.publisher(), 500);
        validateLength(draft.publishedDate(), 40);
        validateLength(draft.isbn(), 40);
        BookIdentifier.normalize(draft.identifiers());
        BookIdentifier.normalizeRating(draft.rating());
        validateLength(draft.description(), 20_000);
        validateLength(draft.series(), 500);
        validateLength(draft.authorBiography(), 20_000);
        validateLength(draft.tableOfContents(), 40_000);
        validateList(draft.authors(), 20, 500);
        validateList(draft.translators(), 20, 500);
        validateList(draft.tags(), 50, 200);
        if (draft.seriesIndex() != null) {
            var seriesIndex = draft.seriesIndex().stripTrailingZeros();
            if (Math.max(0, seriesIndex.scale()) > 3 || seriesIndex.precision() - seriesIndex.scale() > 7) {
                throw ApiException.localizedBadRequest("INVALID_SERIES_INDEX", "error.upload.invalid_series_index");
            }
        }
        com.elexvx.humite.catalog.ThemaSubjects.validate(draft.subjectCodes());
        if (draft.sources().size() > METADATA_SOURCE_FIELDS.size()
                || draft.sources().keySet().stream().anyMatch(key -> !METADATA_SOURCE_FIELDS.contains(key))) {
            throw ApiException.localizedBadRequest("INVALID_METADATA_SOURCE", "error.upload.invalid_metadata_source");
        }
        validateExtension(paths.normalizeRelative(draft.targetPath()), format);
    }

    private void validateCommitDraft(MetadataDraft draft, BookFormat format) {
        validateDraftSafety(draft, format);
        if (draft.title() == null || draft.title().isBlank()) {
            throw ApiException.localizedBadRequest("INVALID_BOOK_TITLE", "error.metadata.title_required");
        }
        if (clean(draft.authors()).isEmpty()) {
            throw ApiException.localizedBadRequest("INVALID_BOOK_AUTHORS", "error.upload.authors_required");
        }
    }

    private void validateUploadKnowledgeDraft(BookUpload upload, Principal principal) {
        KnowledgeDraft draft = upload.draftMetadata().knowledgeDraft();
        if (draft == null) return;
        if (knowledgeDrafts == null) throw new IllegalStateException(messages.get("error.upload.knowledge_draft_unconfigured"));
        BookTextSampler.Sample sample = draft.points() == null || draft.points().isEmpty() ? null : sampleUploadTextForDraft(upload.id(), principal);
        knowledgeDrafts.validateUpload(draft, upload.fingerprint(), sample);
    }

    private BookTextSampler.Sample sampleUploadTextForDraft(UUID id, Principal principal) {
        try {
            return sampleText(id, principal);
        } catch (ApiException exception) {
            throw exception;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw ApiException.localizedConflict("UPLOAD_FILE_CHANGED", "error.upload.text_read_interrupted");
        } catch (Exception exception) {
            throw ApiException.localizedConflict("UPLOAD_FILE_CHANGED", "error.upload.knowledge_verify_failed");
        }
    }

    private void validateUploadKnowledgeDraft(BookUpload upload, Path staged) throws Exception {
        KnowledgeDraft draft = upload.draftMetadata().knowledgeDraft();
        if (draft == null) return;
        if (knowledgeDrafts == null) throw new IllegalStateException(messages.get("error.upload.knowledge_draft_unconfigured"));
        BookTextSampler.Sample sample = null;
        if (draft.points() != null && !draft.points().isEmpty()) {
            requireUploadFingerprint(staged, upload.fingerprint());
            sample = new BookTextSampler().sample(staged, upload.format());
            requireUploadFingerprint(staged, upload.fingerprint());
        }
        knowledgeDrafts.validateUpload(draft, upload.fingerprint(), sample);
    }

    private void validateLength(String value, int max) {
        if (value != null && value.length() > max) {
            throw ApiException.localizedBadRequest("METADATA_TOO_LONG", "error.upload.metadata_too_long");
        }
    }

    private void validateList(List<String> values, int maxItems, int maxLength) {
        if (values.size() > maxItems || values.stream().anyMatch(value -> value.length() > maxLength)) {
            throw ApiException.localizedBadRequest("METADATA_TOO_LONG", "error.upload.metadata_too_long");
        }
    }

    private void validateExtension(String path, BookFormat format) {
        if (path == null || !path.toLowerCase(Locale.ROOT).endsWith("." + format.name().toLowerCase(Locale.ROOT))) {
            throw ApiException.localizedBadRequest(
                    "UPLOAD_TARGET_FORMAT_MISMATCH", "error.upload.target_format_mismatch");
        }
    }

    private void markChanges(Map<String, MetadataSource> sources, MetadataDraft before, MetadataDraft after,
                             Map<String, MetadataSource> requestedSources, List<MetadataCandidate> candidates) {
        mark(sources, "title", before.title(), after.title(), requestedSources, after, candidates);
        mark(sources, "subtitle", before.subtitle(), after.subtitle(), requestedSources, after, candidates);
        mark(sources, "authors", before.authors(), after.authors(), requestedSources, after, candidates);
        mark(sources, "translators", before.translators(), after.translators(), requestedSources, after, candidates);
        mark(sources, "language", before.language(), after.language(), requestedSources, after, candidates);
        mark(sources, "publisher", before.publisher(), after.publisher(), requestedSources, after, candidates);
        mark(sources, "publishedDate", before.publishedDate(), after.publishedDate(), requestedSources, after, candidates);
        mark(sources, "isbn", before.isbn(), after.isbn(), requestedSources, after, candidates);
        mark(sources, "identifiers", before.identifiers(), after.identifiers(), requestedSources, after, candidates);
        mark(sources, "rating", before.rating(), after.rating(), requestedSources, after, candidates);
        mark(sources, "description", before.description(), after.description(), requestedSources, after, candidates);
        mark(sources, "authorBiography", before.authorBiography(), after.authorBiography(), requestedSources, after, candidates);
        mark(sources, "tableOfContents", before.tableOfContents(), after.tableOfContents(), requestedSources, after, candidates);
        mark(sources, "subjectCodes", before.subjectCodes(), after.subjectCodes(), requestedSources, after, candidates);
        mark(sources, "series", before.series(), after.series(), requestedSources, after, candidates);
        mark(sources, "seriesIndex", before.seriesIndex(), after.seriesIndex(), requestedSources, after, candidates);
        mark(sources, "tags", before.tags(), after.tags(), requestedSources, after, candidates);
    }

    private void mark(Map<String, MetadataSource> sources, String field, Object before, Object after,
                      Map<String, MetadataSource> requestedSources, MetadataDraft draft, List<MetadataCandidate> candidates) {
        MetadataSource requested = requestedSources.get(field);
        if (Objects.equals(before, after)) {
            if (sources.get(field) == MetadataSource.MANUAL) return;
            if ((requested == MetadataSource.OPEN_LIBRARY
                    || requested == MetadataSource.WIKIDATA || requested == MetadataSource.AI)
                    && matchesCandidate(field, requested, draft, candidates)) sources.put(field, requested);
            return;
        }
        if (requested != MetadataSource.OPEN_LIBRARY
                && requested != MetadataSource.WIKIDATA && requested != MetadataSource.AI) {
            sources.put(field, MetadataSource.MANUAL);
            return;
        }
        sources.put(field, matchesCandidate(field, requested, draft, candidates) ? requested : MetadataSource.MANUAL);
    }

    private boolean matchesCandidate(String field, MetadataSource source, MetadataDraft draft, List<MetadataCandidate> candidates) {
        return candidates.stream().filter(candidate -> candidate.provider() == source).anyMatch(candidate -> switch (field) {
            case "title" -> blank(candidate.title()) != null && Objects.equals(blank(candidate.title()), draft.title());
            case "subtitle" -> blank(candidate.subtitle()) != null && Objects.equals(blank(candidate.subtitle()), draft.subtitle());
            case "authors" -> candidate.authors() != null && !candidate.authors().isEmpty() && clean(candidate.authors()).equals(draft.authors());
            case "language" -> blank(candidate.language()) != null && Objects.equals(blank(candidate.language()), draft.language());
            case "publisher" -> blank(candidate.publisher()) != null && Objects.equals(blank(candidate.publisher()), draft.publisher());
            case "publishedDate" -> blank(candidate.publishedDate()) != null && Objects.equals(blank(candidate.publishedDate()), draft.publishedDate());
            case "isbn" -> blank(candidate.isbn()) != null && Objects.equals(blank(candidate.isbn()), draft.isbn());
            case "identifiers" -> blank(candidate.isbn()) != null && draft.identifiers() != null
                    && draft.identifiers().size() == 1
                    && Objects.equals(blank(candidate.isbn()), BookIdentifier.extractIsbn(draft.identifiers()));
            case "description" -> blank(candidate.description()) != null && Objects.equals(blank(candidate.description()), draft.description());
            case "tags" -> candidate.tags() != null && !candidate.tags().isEmpty() && clean(candidate.tags()).equals(draft.tags());
            default -> false;
        });
    }

    private LibraryRoot writableRoot(UUID id, long requiredBytes) {
        LibraryRoot root = roots.findById(id)
                .orElseThrow(() -> ApiException.localizedNotFound("LIBRARY_ROOT_NOT_FOUND", "error.upload.library_root_not_found"));
        if (root.status() != LibraryRoot.RootStatus.ONLINE || !root.canWrite() || !root.canStage()) {
            throw ApiException.localizedConflict("ROOT_READ_ONLY", "error.upload.root_read_only");
        }
        if (root.freeBytes() != null && root.freeBytes() < requiredBytes + 64L * 1024 * 1024) {
            throw ApiException.localizedConflict("INSUFFICIENT_SPACE", "error.upload.insufficient_space");
        }
        return root;
    }

    private Path rootPath(LibraryRoot root) {
        try { return Path.of(root.canonicalPath() == null ? root.configuredPath() : root.canonicalPath()).toRealPath(); }
        catch (Exception exception) { throw ApiException.localizedConflict("ROOT_OFFLINE", "error.upload.root_offline"); }
    }

    private Path internalTarget(Path root, String relative) {
        if (relative == null || !(com.elexvx.humite.filemanagement.InternalPaths.startsWith(relative, ".humite-staging/uploads/")
                || com.elexvx.humite.filemanagement.InternalPaths.startsWith(relative, ".humite-assets/covers/"))) {
            throw new IllegalArgumentException(messages.get("error.upload.internal_path_invalid"));
        }
        Path target = root.resolve(relative).normalize();
        if (!target.startsWith(root)) throw new IllegalArgumentException(messages.get("error.upload.internal_path_outside"));
        return target;
    }

    private Path uploadStagingFile(Path root, BookUploadModels.UploadEntity upload) {
        String expectedRelative = ".humite-staging/uploads/" + upload.id() + "/book.part";
        if (!expectedRelative.equals(upload.stagingPath())
                && !expectedRelative.replace(".humite-", ".silvae-").equals(upload.stagingPath())) {
            throw ApiException.localizedConflict("UPLOAD_STAGING_PATH_INVALID", "error.upload.staging_path_mismatch");
        }
        Path staged = internalTarget(root, upload.stagingPath());
        Path current = root;
        for (Path segment : root.relativize(staged)) {
            current = current.resolve(segment);
            if (Files.isSymbolicLink(current)) {
                throw ApiException.localizedConflict("UPLOAD_STAGING_PATH_INVALID", "error.upload.staging_path_symlink");
            }
        }
        if (!Files.isRegularFile(staged, LinkOption.NOFOLLOW_LINKS) || !Files.isReadable(staged)) {
            throw ApiException.localizedConflict("UPLOAD_FILE_MISSING", "error.upload.file_missing");
        }
        return staged;
    }

    private void requireUploadFingerprint(Path staged, String expectedFingerprint) {
        if (expectedFingerprint == null || expectedFingerprint.isBlank()) {
            throw ApiException.localizedConflict("UPLOAD_FILE_CHANGED", "error.upload.fingerprint_missing");
        }
        try {
            if (!expectedFingerprint.equals(fingerprints.sha256(staged))) {
                throw ApiException.localizedConflict("UPLOAD_FILE_CHANGED", "error.upload.fingerprint_mismatch");
            }
        } catch (ApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw ApiException.localizedConflict("UPLOAD_FILE_MISSING", "error.upload.file_unreadable");
        }
    }

    private record UploadTextSource(BookUploadModels.UploadEntity upload, Path staged) {}

    private void ensureInternalDirectory(Path root, Path directory) throws Exception {
        Path relative = root.relativize(directory.normalize());
        Path current = root;
        for (Path segment : relative) {
            current = current.resolve(segment);
            if (Files.exists(current, LinkOption.NOFOLLOW_LINKS)) {
                if (Files.isSymbolicLink(current) || !Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) {
                    throw new IllegalArgumentException(messages.get("error.upload.target_dir_unsafe"));
                }
            } else Files.createDirectory(current);
            if (!current.toRealPath().startsWith(root)) {
                throw new IllegalArgumentException(messages.get("error.upload.target_dir_outside"));
            }
        }
    }

    private void moveWithAtomicFallback(Path source, Path target) throws IOException {
        try {
            Files.move(source, target, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException unsupported) {
            Files.move(source, target);
        }
    }

    // 补偿尝试把已移动内容退回暂存区；数据库提交由事务模板统一保证原子性。
    // Compensation attempts to return moved content to staging; database persistence is committed atomically via TransactionTemplate.
    private void compensate(Path staged, Path target, boolean bookMoved, Path stagedCover, Path asset, boolean coverMoved) {
        try {
            if (bookMoved && target != null && Files.exists(target, LinkOption.NOFOLLOW_LINKS)
                    && !Files.exists(staged, LinkOption.NOFOLLOW_LINKS)) {
                moveWithAtomicFallback(target, staged);
            }
        } catch (Exception exception) {
            log.warn("Failed to compensate moved book file target={} staged={}: {}", target, staged, exception.getMessage());
        }
        try {
            if (coverMoved && asset != null && stagedCover != null
                    && Files.exists(asset, LinkOption.NOFOLLOW_LINKS)
                    && !Files.exists(stagedCover, LinkOption.NOFOLLOW_LINKS)) {
                moveWithAtomicFallback(asset, stagedCover);
                cleanupEmpty(asset.getParent());
            }
        } catch (Exception exception) {
            log.warn(
                    "Failed to compensate moved cover file asset={} stagedCover={}: {}",
                    asset,
                    stagedCover,
                    exception.getMessage());
        }
    }

    private Path targetOrNull(Path root, String relative) {
        try { return root.resolve(paths.normalizeRelative(relative)).normalize(); }
        catch (Exception ignored) { return null; }
    }

    private String uploadStagingDirectory(BookUploadModels.UploadEntity upload) {
        String expected = ".humite-staging/uploads/" + upload.id() + "/book.part";
        if (!expected.equals(upload.stagingPath())
                && !expected.replace(".humite-", ".silvae-").equals(upload.stagingPath())) {
            throw new IllegalArgumentException(messages.get("error.upload.staging_path_mismatch"));
        }
        return upload.stagingPath().substring(0, upload.stagingPath().lastIndexOf('/'));
    }

    private void deleteUploadFiles(BookUploadModels.UploadEntity upload) {
        try {
            LibraryRoot root = roots.findById(upload.libraryRootId())
                    .orElseThrow(() -> ApiException.localizedNotFound("LIBRARY_ROOT_NOT_FOUND", "error.upload.library_root_not_found"));
            Path rootPath = rootPath(root);
            Path directory = internalTarget(rootPath, uploadStagingDirectory(upload));
            if (Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS) && !Files.isSymbolicLink(directory)) {
                try (var stream = Files.list(directory)) {
                    for (Path file : stream.toList()) {
                        deleteQuietly(file);
                    }
                }
                Files.deleteIfExists(directory);
            }
        } catch (Exception exception) {
            log.warn("Failed to delete upload staging files uploadId={}: {}", upload.id(), exception.getMessage());
        }
    }

    private void deleteUploadFilesForCancellation(BookUploadModels.UploadEntity upload) {
        try {
            LibraryRoot root = roots.findById(upload.libraryRootId())
                    .orElseThrow(() -> new IOException(messages.get("error.upload.library_root_not_found")));
            Path rootPath = rootPath(root);
            Path directory = internalTarget(rootPath, uploadStagingDirectory(upload));
            if (Files.isSymbolicLink(directory)) throw new IOException(messages.get("error.upload.staging_path_symlink"));
            if (!Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) return;
            try (var stream = Files.list(directory)) {
                for (Path file : stream.toList()) {
                    if (Files.isSymbolicLink(file) || !file.normalize().startsWith(directory)) {
                        throw new IOException(messages.get("error.upload.staging_path_invalid"));
                    }
                    Files.deleteIfExists(file);
                }
            }
            Files.deleteIfExists(directory);
        } catch (Exception exception) {
            throw ApiException.localized(HttpStatus.INTERNAL_SERVER_ERROR, "UPLOAD_CLEANUP_FAILED",
                    "error.upload.cleanup_failed");
        }
    }

    private BookUploadModels.UploadEntity owned(UUID id, UUID actor) {
        return uploads.findOwned(id, actor)
                .orElseThrow(() -> ApiException.localizedNotFound("UPLOAD_NOT_FOUND", "error.upload.not_found"));
    }

    private BookUploadModels.UploadEntity requireReady(BookUploadModels.UploadEntity upload) {
        if (upload.status() != BookUploadStatus.READY_FOR_REVIEW) {
            throw ApiException.localizedConflict("UPLOAD_STATE", "error.upload.state_not_ready");
        }
        return upload;
    }

    private com.elexvx.humite.users.HumiteUser actorUser(Principal principal) {
        if (principal == null) throw ApiException.localizedForbidden("AUTH_REQUIRED", "error.security.auth_required");
        return users.findByUsername(principal.getName())
                .orElseThrow(() -> ApiException.localizedForbidden("AUTH_REQUIRED", "error.security.auth_required"));
    }

    private UUID actor(Principal principal) { return actorUser(principal).id(); }
    private BookFormat format(String filename) {
        String lower = basename(filename).toLowerCase(Locale.ROOT);
        if (lower.endsWith(".epub")) return BookFormat.EPUB;
        if (lower.endsWith(".pdf")) return BookFormat.PDF;
        throw ApiException.localized(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "UNSUPPORTED_BOOK_FORMAT", "error.upload.unsupported_format");
    }
    private String basename(String value) {
        if (value == null || value.isBlank() || value.indexOf('\0') >= 0) {
            throw new IllegalArgumentException(messages.get("error.upload.invalid_filename"));
        }
        String name = value.replace('\\', '/');
        name = name.substring(name.lastIndexOf('/') + 1).strip();
        if (name.isBlank() || name.length() > 500) {
            throw new IllegalArgumentException(messages.get("error.upload.invalid_filename"));
        }
        return name;
    }
    private List<String> clean(List<String> values) { return values == null ? List.of() : values.stream().filter(value -> value != null && !value.isBlank()).map(String::strip).distinct().toList(); }
    private String draftTitle(String value) { return value == null ? "" : value.strip(); }
    private String blank(String value) { return value == null || value.isBlank() ? null : value.strip(); }
    private String relative(Path root, Path target) { return root.relativize(target).toString().replace('\\', '/'); }
    private static boolean isContentClaimConflict(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sql && "23505".equals(sql.getSQLState())
                    && sql.getMessage() != null && sql.getMessage().contains("DUPLICATE_FINGERPRINT")) return true;
        }
        return false;
    }

    private String safeMessage(Exception exception) {
        if (exception instanceof ApiException api) {
            String resolved = api.messageKey() != null
                    ? messages.get(api.messageKey(), api.messageArgs())
                    : api.getMessage();
            return boundedMessage(resolved, "error.upload.operation_failed");
        }
        if (exception instanceof FileInspector.LocalizedIoException localized) {
            return boundedMessage(messages.get(localized.messageKey(), localized.messageArgs()),
                    "error.upload.operation_failed");
        }
        if (exception instanceof ZipException || exception.getCause() instanceof ZipException) {
            return messages.get("error.upload.invalid_epub_archive");
        }
        if (exception instanceof IllegalArgumentException || exception instanceof IllegalStateException) {
            return boundedMessage(exception.getMessage(), "error.upload.operation_failed");
        }
        return messages.get("error.upload.operation_failed");
    }

    private String boundedMessage(String value, String fallbackKey) {
        if (value == null || value.isBlank()) {
            return messages.get(fallbackKey);
        }
        return value.substring(0, Math.min(500, value.length()));
    }
    private String safeAudit(String value) {
        if (value == null) return "";
        String clean = value.replaceAll("[^a-zA-Z0-9_.-]", "");
        return clean.substring(0, Math.min(80, clean.length()));
    }
    private void deleteQuietly(Path path) {
        try {
            Files.deleteIfExists(path);
        } catch (Exception exception) {
            log.warn("Failed to delete file path={}: {}", path, exception.getMessage());
        }
    }
    private void cleanupEmpty(Path directory) { try { Files.deleteIfExists(directory); } catch (Exception ignored) {} }

    public record CoverLocation(Path path, String mimeType) {}
}
