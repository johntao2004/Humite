package com.elexvx.humite.catalog;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookMetadataRepository.MetadataPatch;
import com.elexvx.humite.catalog.knowledge.KnowledgeDraft;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.filemanagement.BookTitleFilename;
import com.elexvx.humite.filemanagement.FileOperationModels.ExecuteRequest;
import com.elexvx.humite.filemanagement.FileOperationModels.FileConflict;
import com.elexvx.humite.filemanagement.FileOperationModels.Operation;
import com.elexvx.humite.filemanagement.FileOperationModels.Preview;
import com.elexvx.humite.filemanagement.FileOperationModels.PreviewRequest;
import com.elexvx.humite.filemanagement.FileOperationService;
import com.elexvx.humite.filemanagement.FileOperationType;
import com.elexvx.humite.filemanagement.PathPolicy;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.security.Principal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/books")
@PreAuthorize("isAuthenticated()")
// 书目与封面权限由 RBAC 策略控制；保存同时自动处理标题重命名与原文件写回的冲突检查。
// Bibliography/cover editing follows RBAC grants; saving also handles automatic title-rename and metadata writeback conflict checks.
public class MetadataController {
    private final BookMetadataRepository metadata;
    private final MetadataEditingService editing;
    private final BookRepository books;
    private final FileOperationService fileOperations;
    private final BookCoverService covers;
    private final com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway source;
    private final PathPolicy pathPolicy;
    private final BookStatusService bookStatus;
    private final HumiteMessages messages;
    private final RolePermissionService permissions;

    public MetadataController(BookMetadataRepository metadata, BookRepository books, FileOperationService fileOperations,
                              BookCoverService covers, MetadataEditingService editing,
                              com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway source) {
        this(metadata, books, fileOperations, covers, editing, source, new PathPolicy(), null, null, null);
    }

    @Autowired
    public MetadataController(BookMetadataRepository metadata, BookRepository books, FileOperationService fileOperations,
                              BookCoverService covers, MetadataEditingService editing,
                              com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway source,
                              ObjectProvider<PathPolicy> pathPolicyProvider,
                              ObjectProvider<BookStatusService> bookStatusProvider,
                              ObjectProvider<HumiteMessages> messagesProvider,
                              ObjectProvider<RolePermissionService> permissionsProvider) {
        this(metadata, books, fileOperations, covers, editing, source,
                pathPolicyProvider == null ? new PathPolicy() : pathPolicyProvider.getIfAvailable(PathPolicy::new),
                bookStatusProvider == null ? null : bookStatusProvider.getIfAvailable(),
                messagesProvider == null ? null : messagesProvider.getIfAvailable(),
                permissionsProvider == null ? null : permissionsProvider.getIfAvailable());
    }

    MetadataController(BookMetadataRepository metadata, BookRepository books, FileOperationService fileOperations,
                       BookCoverService covers, MetadataEditingService editing,
                       com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway source,
                       PathPolicy pathPolicy, BookStatusService bookStatus, HumiteMessages messages) {
        this(metadata, books, fileOperations, covers, editing, source, pathPolicy, bookStatus, messages, null);
    }

    private MetadataController(BookMetadataRepository metadata, BookRepository books, FileOperationService fileOperations,
                               BookCoverService covers, MetadataEditingService editing,
                               com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway source,
                               PathPolicy pathPolicy, BookStatusService bookStatus, HumiteMessages messages,
                               RolePermissionService permissions) {
        this.metadata = metadata;
        this.editing = editing;
        this.source = source;
        this.books = books;
        this.fileOperations = fileOperations;
        this.covers = covers;
        this.pathPolicy = pathPolicy == null ? new PathPolicy() : pathPolicy;
        this.bookStatus = bookStatus;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
        this.permissions = permissions;
    }

    @GetMapping("/{id}/metadata")
    BookMetadataRepository.BookMetadata get(@PathVariable UUID id, Principal principal) {
        var found = metadata.find(id).orElseThrow(() -> ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found"));
        return withUserState(found, principal);
    }

    @GetMapping("/{id}/bibliography-source")
    com.elexvx.humite.filemanagement.infrastructure.BookBibliographyReader.Source source(@PathVariable UUID id) throws Exception {
        var file = books.findPreferredFile(id).orElseThrow(() -> ApiException.localizedNotFound("BOOK_FILE_NOT_FOUND", "error.catalog.book_file_unavailable"));
        return source.bibliography(file);
    }

    @PatchMapping("/{id}/metadata")
    MetadataResult update(@PathVariable UUID id, @Valid @RequestBody MetadataRequest input, Principal principal) {
        requireEditPermission(principal);
        var current = metadata.find(id).orElseThrow(() -> ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found"));
        List<String> requested = input.manualFields() == null ? List.of() : Arrays.asList(input.manualFields());
        boolean hasIdentifiersRequest = requested.contains("identifiers");
        List<BookIdentifier> normalizedIdentifiers = hasIdentifiersRequest
                ? BookIdentifier.normalize(input.identifiers())
                : (input.identifiers() == null ? BookIdentifier.deriveFromIsbn(input.isbn()) : BookIdentifier.normalize(input.identifiers()));
        String effectiveIsbn = hasIdentifiersRequest
                ? BookIdentifier.extractIsbn(normalizedIdentifiers) : input.isbn();
        Integer normalizedRating = BookIdentifier.normalizeRating(input.rating());
        MetadataPatch patch = new MetadataPatch(input.title(), input.subtitle(), input.authors(), input.translators(),
                input.language(), input.publisher(), input.publishedDate(), effectiveIsbn, normalizedIdentifiers,
                normalizedRating, input.description(), input.series(), input.seriesIndex(), input.tags(),
                input.subjectCodes(), input.manualFields(), input.authorBiography(), input.tableOfContents());
        if (requested.contains("title") && (patch.title() == null || patch.title().isBlank())) {
            throw ApiException.localizedBadRequest("INVALID_BOOK_TITLE", "error.metadata.title_required");
        }
        if (requested.contains("authors") && (patch.authors() == null || patch.authors().stream().noneMatch(a -> a != null && !a.isBlank()))) {
            throw ApiException.localizedBadRequest("INVALID_BOOK_AUTHORS", "error.metadata.authors_required");
        }

        boolean confirmConflicts = Boolean.TRUE.equals(input.confirmFileConflicts());
        List<FileConflict> allConflicts = new ArrayList<>();
        String newTitle = patch.title() == null ? null : patch.title().strip();
        String targetTitle = requested.contains("title") && newTitle != null && !newTitle.isBlank()
                ? newTitle : current.title();
        if (targetTitle != null && !targetTitle.isBlank()) {
            for (BookFile file : books.findActiveFiles(id)) {
                String target = BookTitleFilename.inDirectory(file.relativePath(), targetTitle, file.format(), pathPolicy);
                if (target.equals(file.relativePath())) continue;
                if (file.status() != BookFileStatus.AVAILABLE) {
                    allConflicts.add(new FileConflict("BOOK_FILE_UNAVAILABLE",
                            messages.get("error.title_sync.file_unavailable"), file.relativePath()));
                    continue;
                }
                String filename = target.substring(target.lastIndexOf('/') + 1);
                String stem = filename.substring(0, filename.length() - file.format().name().length() - 1);
                Preview renamePreview = fileOperations.previewTitleRename(file, stem, principal);
                if (renamePreview != null && renamePreview.conflicts() != null) {
                    allConflicts.addAll(renamePreview.conflicts());
                }
            }
        }
        if (input.writeBack()) {
            Optional<BookFile> targetFileOpt = input.bookFileId() == null
                    ? books.findPreferredFile(id) : books.findFile(input.bookFileId());
            if (targetFileOpt.isEmpty() || targetFileOpt.get().status() != BookFileStatus.AVAILABLE) {
                String conflictPath = targetFileOpt.map(BookFile::relativePath).orElse(id.toString());
                allConflicts.add(new FileConflict("BOOK_FILE_UNAVAILABLE",
                        messages.get("error.catalog.book_file_unavailable"), conflictPath));
            } else {
                BookFile file = targetFileOpt.get();
                String expectedFingerprint = input.expectedFingerprint() == null
                        ? file.fingerprint() : input.expectedFingerprint();
                Preview wbPreview = fileOperations.preview(new PreviewRequest(file.id(), FileOperationType.WRITE_METADATA,
                        null, null, expectedFingerprint, null, null), principal);
                if (wbPreview != null && wbPreview.conflicts() != null) {
                    allConflicts.addAll(wbPreview.conflicts());
                }
            }
        }
        if (!allConflicts.isEmpty() && !confirmConflicts) {
            throw ApiException.localizedConflictWithProperties("FILE_OPERATION_CONFLICT",
                    Map.of("conflicts", List.copyOf(allConflicts)), "error.metadata.file_conflict");
        }

        if (confirmConflicts) {
            editing.update(id, patch, input.publiclyVisible(), input.knowledgeDraft(), input.knowledgeTerms(), principal, true);
        } else {
            editing.update(id, patch, input.publiclyVisible(), input.knowledgeDraft(), input.knowledgeTerms(), principal);
        }

        Preview preview = null;
        Operation operation = null;
        if (input.writeBack()) {
            Optional<BookFile> targetFileOpt = input.bookFileId() == null
                    ? books.findPreferredFile(id) : books.findFile(input.bookFileId());
            if (targetFileOpt.isPresent() && targetFileOpt.get().status() == BookFileStatus.AVAILABLE) {
                BookFile file = targetFileOpt.get();
                String expectedFingerprint = input.expectedFingerprint() == null
                        ? file.fingerprint() : input.expectedFingerprint();
                preview = fileOperations.preview(new PreviewRequest(file.id(), FileOperationType.WRITE_METADATA,
                        null, null, expectedFingerprint, null, null), principal);
                if (preview != null && preview.conflicts().isEmpty()) {
                    operation = fileOperations.executeWriteMetadataSync(
                            new ExecuteRequest(preview.previewToken(), preview.expectedFingerprint()),
                            "writeback-" + UUID.randomUUID(), principal);
                }
            }
        }
        return new MetadataResult(withUserState(metadata.find(id).orElseThrow(), principal), preview, operation);
    }

    private BookMetadataRepository.BookMetadata withUserState(BookMetadataRepository.BookMetadata found, Principal principal) {
        if (principal == null) return found;
        if (bookStatus == null) return found.withUserState(false, false);
        var state = bookStatus.findUserState(principal, found.id());
        return found.withUserState(state.isRead(), state.archived());
    }

    @PutMapping(path = "/{id}/cover", consumes = {MediaType.IMAGE_JPEG_VALUE, MediaType.IMAGE_PNG_VALUE, "image/webp", MediaType.APPLICATION_OCTET_STREAM_VALUE})
    void cover(@PathVariable UUID id, @RequestBody byte[] bytes, Principal principal) {
        requireEditPermission(principal);
        covers.upload(id, bytes, principal);
    }

    @DeleteMapping("/{id}/cover")
    void resetCover(@PathVariable UUID id, Principal principal) {
        requireEditPermission(principal);
        covers.reset(id, principal);
    }

    private void requireEditPermission(Principal principal) {
        if (permissions != null) {
            permissions.require(principal, "library.edit");
            return;
        }
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        boolean manager = authentication != null && authentication.getAuthorities().stream()
                .anyMatch(authority -> "ROLE_OWNER".equals(authority.getAuthority()) || "ROLE_ADMIN".equals(authority.getAuthority()));
        if (!manager) {
            throw ApiException.localizedForbidden("ACCESS_DENIED", "error.security.access_denied");
        }
    }

    public record MetadataRequest(@Size(max = 500) String title, @Size(max = 500) String subtitle,
                                  List<@Size(max = 300) String> authors, List<@Size(max = 300) String> translators,
                                  @Size(max = 1024) String language, @Size(max = 500) String publisher,
                                  @Size(max = 40) String publishedDate, @Size(max = 40) String isbn,
                                  @Size(max = 30) List<@Valid BookIdentifier> identifiers,
                                  @Min(0) @Max(5) Integer rating,
                                  @Size(max = 20_000) String description, @Size(max = 500) String series,
                                  BigDecimal seriesIndex, List<@Size(max = 200) String> tags,
                                  @Size(max = 4) List<@Size(max = 32) String> subjectCodes,
                                  String[] manualFields, boolean writeBack, UUID bookFileId, String expectedFingerprint,
                                  Boolean confirmFileConflicts, Boolean publiclyVisible,
                                  @Size(max = 20_000) String authorBiography, @Size(max = 40_000) String tableOfContents,
                                  KnowledgeDraft knowledgeDraft, @Size(max = 50) List<@Size(max = 60) String> knowledgeTerms) {
        public MetadataRequest(@Size(max = 500) String title, @Size(max = 500) String subtitle,
                               List<@Size(max = 300) String> authors, List<@Size(max = 300) String> translators,
                               @Size(max = 1024) String language, @Size(max = 500) String publisher,
                               @Size(max = 40) String publishedDate, @Size(max = 40) String isbn,
                               @Size(max = 20_000) String description, @Size(max = 500) String series,
                               BigDecimal seriesIndex, List<@Size(max = 200) String> tags,
                               @Size(max = 4) List<@Size(max = 32) String> subjectCodes,
                               String[] manualFields, boolean writeBack, UUID bookFileId, String expectedFingerprint,
                               Boolean publiclyVisible, @Size(max = 20_000) String authorBiography,
                               @Size(max = 40_000) String tableOfContents) {
            this(title, subtitle, authors, translators, language, publisher, publishedDate, isbn, null, null,
                    description, series, seriesIndex, tags, subjectCodes, manualFields, writeBack, bookFileId,
                    expectedFingerprint, null, publiclyVisible, authorBiography, tableOfContents, null, null);
        }

        public MetadataRequest(String title, String subtitle, List<String> authors, List<String> translators,
                               String language, String publisher, String publishedDate, String isbn, String description, String series,
                               BigDecimal seriesIndex, List<String> tags, List<String> subjectCodes, String[] manualFields,
                               boolean writeBack, UUID bookFileId, String expectedFingerprint, Boolean publiclyVisible,
                               String authorBiography, String tableOfContents, KnowledgeDraft knowledgeDraft) {
            this(title, subtitle, authors, translators, language, publisher, publishedDate, isbn, null, null,
                    description, series, seriesIndex, tags, subjectCodes, manualFields, writeBack, bookFileId,
                    expectedFingerprint, null, publiclyVisible, authorBiography, tableOfContents, knowledgeDraft, null);
        }

        public MetadataRequest(String title, String subtitle, List<String> authors, List<String> translators,
                               String language, String publisher, String publishedDate, String isbn, String description, String series,
                               BigDecimal seriesIndex, List<String> tags, List<String> subjectCodes, String[] manualFields,
                               boolean writeBack, UUID bookFileId, String expectedFingerprint, Boolean publiclyVisible,
                               String authorBiography, String tableOfContents, KnowledgeDraft knowledgeDraft,
                               List<String> knowledgeTerms) {
            this(title, subtitle, authors, translators, language, publisher, publishedDate, isbn, null, null,
                    description, series, seriesIndex, tags, subjectCodes, manualFields, writeBack, bookFileId,
                    expectedFingerprint, null, publiclyVisible, authorBiography, tableOfContents, knowledgeDraft, knowledgeTerms);
        }

        public MetadataRequest {
            if (manualFields == null) {
                List<String> supplied = new ArrayList<>();
                if (title != null) supplied.add("title");
                if (subtitle != null) supplied.add("subtitle");
                if (authors != null) supplied.add("authors");
                if (translators != null) supplied.add("translators");
                if (language != null) supplied.add("language");
                if (publisher != null) supplied.add("publisher");
                if (publishedDate != null) supplied.add("publishedDate");
                if (isbn != null) supplied.add("isbn");
                if (identifiers != null) supplied.add("identifiers");
                if (rating != null) supplied.add("rating");
                if (description != null) supplied.add("description");
                if (authorBiography != null) supplied.add("authorBiography");
                if (tableOfContents != null) supplied.add("tableOfContents");
                if (series != null) supplied.add("series");
                if (seriesIndex != null) supplied.add("seriesIndex");
                if (tags != null) supplied.add("tags");
                if (subjectCodes != null) supplied.add("subjectCodes");
                manualFields = supplied.toArray(String[]::new);
            }
        }
    }
    public record MetadataResult(BookMetadataRepository.BookMetadata metadata, Preview writeBackPreview, Operation writeBackOperation) {
        public MetadataResult(BookMetadataRepository.BookMetadata metadata, Preview writeBackPreview) {
            this(metadata, writeBackPreview, null);
        }
    }
}
