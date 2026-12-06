package com.elexvx.humite.ingestion.upload;

import static com.elexvx.humite.ingestion.upload.BookUploadModels.*;

import com.elexvx.humite.ai.AiSettingsService;
import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.LocalizedIllegalArgumentException;
import com.elexvx.humite.common.LocalizedMessageException;
import com.elexvx.humite.filemanagement.FileInspector;
import com.elexvx.humite.ingestion.BookMetadataExtractor;
import com.elexvx.humite.ingestion.CatalogIngestionRepository;
import com.elexvx.humite.ingestion.ExtractedBook;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.zip.ZipException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

@Service
public class BookUploadProcessor {
    private final BookUploadRepository uploads;
    private final LibraryRootRepository roots;
    private final CatalogIngestionRepository catalog;
    private final FileInspector inspector;
    private final BookMetadataExtractor extractor;
    private final MetadataEnrichmentService enrichment;
    private final AiSettingsService aiSettings;
    private final HumiteMessages messages;

    public BookUploadProcessor(BookUploadRepository uploads, LibraryRootRepository roots, CatalogIngestionRepository catalog,
                               FileInspector inspector, BookMetadataExtractor extractor, MetadataEnrichmentService enrichment,
                               AiSettingsService aiSettings) {
        this(uploads, roots, catalog, inspector, extractor, enrichment, aiSettings, (HumiteMessages) null);
    }

    @Autowired
    public BookUploadProcessor(BookUploadRepository uploads, LibraryRootRepository roots, CatalogIngestionRepository catalog,
                               FileInspector inspector, BookMetadataExtractor extractor, MetadataEnrichmentService enrichment,
                               AiSettingsService aiSettings, ObjectProvider<HumiteMessages> messagesProvider) {
        this(uploads, roots, catalog, inspector, extractor, enrichment, aiSettings,
                messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    private BookUploadProcessor(BookUploadRepository uploads, LibraryRootRepository roots, CatalogIngestionRepository catalog,
                                FileInspector inspector, BookMetadataExtractor extractor, MetadataEnrichmentService enrichment,
                                AiSettingsService aiSettings, HumiteMessages messages) {
        this.uploads = uploads;
        this.roots = roots;
        this.catalog = catalog;
        this.inspector = inspector;
        this.extractor = extractor;
        this.enrichment = enrichment;
        this.aiSettings = aiSettings;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    // 只处理 INSPECTING 会话；解析产出校对草稿，不在此阶段移动到正式书库路径。
    // Only INSPECTING sessions are processed; parsing produces a review draft without moving into the final catalog path.
    @Async("bookUploadExecutor")
    public void process(java.util.UUID uploadId) {
        var upload = uploads.find(uploadId).orElse(null);
        if (upload == null || upload.status() != BookUploadStatus.INSPECTING) return;
        try {
            var root = roots.findById(upload.libraryRootId()).orElseThrow();
            Path rootPath = Path.of(root.canonicalPath() == null ? root.configuredPath() : root.canonicalPath()).toRealPath();
            Path staged = resolveInternal(rootPath, upload.stagingPath());
            if (!Files.isRegularFile(staged) || Files.size(staged) != upload.declaredSizeBytes()) {
                throw new LocalizedIllegalArgumentException(messages, "error.upload.incomplete");
            }
            var duplicate = catalog.duplicateBookId(upload.fingerprint());
            if (duplicate != null) {
                uploads.duplicate(upload.id(), duplicate);
                return;
            }
            var inspection = inspector.inspect(staged, upload.format());
            if (!inspection.parseable()) {
                throw new LocalizedIllegalArgumentException(messages, "error.upload.unparseable");
            }
            ExtractedBook extracted = extractor.extract(staged, upload.format(), rootPath, upload.fingerprint(), filenameTitle(upload.originalFilename()));
            MetadataDraft detected = draft(extracted, upload.originalFilename(), upload.format());
            MetadataDraft ready = withTarget(detected, defaultTarget(detected, upload.format()));
            var ai = aiSettings.effective();
            var enrichmentResult = enrichment.enrich(ready, ai.enabled() && ai.autoMatch(), null, false);
            ready = withTarget(enrichmentResult.draft(), defaultTarget(enrichmentResult.draft(), upload.format()));
            java.util.UUID[] similar = catalog.similarBooks(ready.title(), String.join(" / ", ready.authors()));
            CoverSource coverSource = upload.format() == BookFormat.PDF && extracted.pageCount() != null && extracted.pageCount() > 0
                    ? CoverSource.PDF_FIRST_PAGE : CoverSource.EMBEDDED;
            uploads.ready(upload.id(), inspection.encrypted(), inspection.drmProtected(), inspection.digitallySigned(),
                    detected, ready, enrichmentResult.candidates(), extracted.coverCacheKey(), coverSource, similar);
        } catch (Exception exception) {
            uploads.failed(uploadId, "INSPECTION_FAILED", safeMessage(exception));
        }
    }

    private MetadataDraft draft(ExtractedBook value, String originalFilename, BookFormat format) {
        Map<String, MetadataSource> sources = new HashMap<>();
        put(sources, "title", value.title(), filenameTitle(originalFilename).equals(value.title()) ? MetadataSource.FILENAME : MetadataSource.FILE);
        put(sources, "subtitle", value.subtitle(), MetadataSource.FILE);
        if (!value.authors().isEmpty()) sources.put("authors", MetadataSource.FILE);
        if (!value.translators().isEmpty()) sources.put("translators", MetadataSource.FILE);
        put(sources, "language", value.language(), MetadataSource.FILE);
        put(sources, "publisher", value.publisher(), MetadataSource.FILE);
        put(sources, "publishedDate", value.publishedDate(), MetadataSource.FILE);
        put(sources, "isbn", value.isbn(), MetadataSource.FILE);
        if (value.identifiers() != null && !value.identifiers().isEmpty()) sources.put("identifiers", MetadataSource.FILE);
        if (value.rating() != null) sources.put("rating", MetadataSource.FILE);
        put(sources, "description", value.description(), MetadataSource.FILE);
        put(sources, "authorBiography", value.authorBiography(), MetadataSource.FILE);
        put(sources, "tableOfContents", value.tableOfContents(), MetadataSource.FILE);
        if (!value.subjectCodes().isEmpty()) sources.put("subjectCodes", MetadataSource.FILE);
        put(sources, "series", value.series(), MetadataSource.FILE);
        if (value.seriesIndex() != null) sources.put("seriesIndex", MetadataSource.FILE);
        if (!value.tags().isEmpty()) sources.put("tags", MetadataSource.FILE);
        return new MetadataDraft(value.title(), value.subtitle(), value.authors(), value.translators(), value.language(),
                value.publisher(), value.publishedDate(), value.isbn(), value.identifiers(), value.rating(),
                value.description(), value.series(), value.seriesIndex(), value.tags(), value.pageCount(),
                value.wordCount(), sources, null, true, value.subjectCodes(), value.authorBiography(),
                value.tableOfContents(), null, null);
    }

    private MetadataDraft withTarget(MetadataDraft value, String target) {
        return new MetadataDraft(value.title(), value.subtitle(), value.authors(), value.translators(), value.language(),
                value.publisher(), value.publishedDate(), value.isbn(), value.identifiers(), value.rating(),
                value.description(), value.series(), value.seriesIndex(), value.tags(), value.pageCount(),
                value.wordCount(), value.sources(), target, value.publiclyVisible(), value.subjectCodes(),
                value.authorBiography(), value.tableOfContents(), value.knowledgeDraft(), value.knowledgeTerms());
    }

    private String defaultTarget(MetadataDraft value, BookFormat format) {
        String author = value.authors().isEmpty() ? messages.get("ingestion.book.unknown_author") : value.authors().getFirst();
        return safeSegment(author) + "/" + safeSegment(value.title()) + "." + format.name().toLowerCase(Locale.ROOT);
    }

    private String safeSegment(String raw) {
        return com.elexvx.humite.filemanagement.BookTitleFilename.segment(raw);
    }

    private String filenameTitle(String filename) {
        int dot = filename.lastIndexOf('.');
        return dot > 0 ? filename.substring(0, dot) : filename;
    }

    private Path resolveInternal(Path root, String relative) throws Exception {
        if (relative == null || !com.elexvx.humite.filemanagement.InternalPaths.startsWith(relative, ".humite-staging/uploads/")) {
            throw new LocalizedIllegalArgumentException(messages, "error.upload.staging_path_invalid");
        }
        Path target = root.resolve(relative).normalize();
        if (!target.startsWith(root) || Files.isSymbolicLink(target)) {
            throw new LocalizedIllegalArgumentException(messages, "error.upload.staging_path_outside");
        }
        return target;
    }

    private void put(Map<String, MetadataSource> sources, String field, String value, MetadataSource source) {
        if (value != null && !value.isBlank()) sources.put(field, source);
    }

    private String safeMessage(Exception exception) {
        if (exception instanceof ApiException api) {
            if (api.messageKey() != null) {
                return boundedMessage(messages.get(api.messageKey(), api.messageArgs()),
                        "error.upload.inspection_failed");
            }
            return messages.get("error.upload.inspection_failed");
        }
        if (exception instanceof LocalizedMessageException localized) {
            return boundedMessage(messages.get(localized.messageKey(), localized.messageArgs()),
                    "error.upload.inspection_failed");
        }
        if (exception instanceof ZipException || exception.getCause() instanceof ZipException) {
            return messages.get("error.upload.invalid_epub_archive");
        }
        return messages.get("error.upload.inspection_failed");
    }

    private String boundedMessage(String value, String fallbackKey) {
        if (value == null || value.isBlank()) {
            return messages.get(fallbackKey);
        }
        return value.substring(0, Math.min(500, value.length()));
    }
}
