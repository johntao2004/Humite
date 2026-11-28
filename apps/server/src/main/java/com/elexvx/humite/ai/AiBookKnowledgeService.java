package com.elexvx.humite.ai;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.catalog.BookFileStatus;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.catalog.knowledge.KnowledgeDraft;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.filemanagement.infrastructure.BookTextSampler;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
import com.elexvx.humite.ingestion.upload.BookUploadModels.BookUpload;
import com.elexvx.humite.ingestion.upload.BookUploadModels.BookUploadStatus;
import com.elexvx.humite.ingestion.upload.BookUploadService;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRole;
import java.security.Principal;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** Consent-based knowledge point preview. This service never writes graph or metadata state. */
@Service
public class AiBookKnowledgeService {
    private record SourceText(BookTextSampler.Sample sample, String fingerprint, String version) {}
    private record Attempt(long started, boolean running) {}

    private final AiMetadataService ai;
    private final RolePermissionService permissions;
    private final BookRepository books;
    private final KnowledgeTextGateway text;
    private final BookUploadService uploads;
    private final HumiteMessages messages;
    private final ConcurrentHashMap<UUID, Attempt> attempts = new ConcurrentHashMap<>();

    public AiBookKnowledgeService(AiMetadataService ai, RolePermissionService permissions, BookRepository books,
                                  KnowledgeTextGateway text, BookUploadService uploads) {
        this(ai, permissions, books, text, uploads, (HumiteMessages) null);
    }

    @Autowired
    public AiBookKnowledgeService(AiMetadataService ai, RolePermissionService permissions, BookRepository books,
                                  KnowledgeTextGateway text, BookUploadService uploads,
                                  ObjectProvider<HumiteMessages> messagesProvider) {
        this(ai, permissions, books, text, uploads,
                messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    AiBookKnowledgeService(AiMetadataService ai, RolePermissionService permissions, BookRepository books,
                           KnowledgeTextGateway text, BookUploadService uploads, HumiteMessages messages) {
        this.ai = ai;
        this.permissions = permissions;
        this.books = books;
        this.text = text;
        this.uploads = uploads;
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
    }

    public KnowledgeDraft generate(AiBookKnowledgeController.Input input, Principal principal) throws Exception {
        if (!input.consent()) throw ApiException.localizedBadRequest("AI_CONSENT_REQUIRED", "error.ai.consent_required.body");
        HumiteUser actor = authorize(input.source(), principal);
        Attempt attempt = acquire(actor.id());
        try {
            if (!ai.hasAvailableProvider(null)) {
                throw ApiException.localizedBadRequest("AI_UNAVAILABLE", "error.ai.unavailable");
            }
            SourceText source = load(input.source(), input.id(), principal);
            if (source.sample().passages().isEmpty()) {
                throw ApiException.localizedBadRequest("AI_SOURCE_EMPTY", "error.ai.source_empty");
            }
            var passages = source.sample().passages().stream()
                    .map(passage -> new AiMetadataService.KnowledgePassage(passage.locator(), passage.text())).toList();
            AiMetadataService.KnowledgeResult generated = ai.extractKnowledge(passages);

            authorize(input.source(), principal);
            SourceText current = load(input.source(), input.id(), principal);
            if (!source.version().equals(current.version())) {
                throw ApiException.localizedConflict("AI_SOURCE_CHANGED", "error.ai.source_changed.knowledge");
            }
            return new KnowledgeDraft(generated.points(), source.fingerprint(), source.sample().passages().size(),
                    Math.max(source.sample().totalSections(), source.sample().passages().size()), generated.providerId());
        } finally {
            attempts.replace(actor.id(), attempt, new Attempt(attempt.started(), false));
        }
    }

    private HumiteUser authorize(AiBookClassificationService.Source source, Principal principal) {
        HumiteUser actor = permissions.actor(principal);
        if (source == AiBookClassificationService.Source.BOOK) {
            permissions.require(principal, "reader.read");
            permissions.require(principal, "library.edit");
        } else {
            if (actor.role() != UserRole.OWNER && actor.role() != UserRole.ADMIN) {
                throw ApiException.localizedForbidden("OWNER_OR_ADMIN_REQUIRED", "error.ai.owner_or_admin_upload_analysis");
            }
            permissions.require(principal, "library.upload");
        }
        return actor;
    }

    private Attempt acquire(UUID actorId) {
        long now = System.currentTimeMillis();
        attempts.entrySet().removeIf(entry -> !entry.getValue().running() && now - entry.getValue().started() > 60_000);
        Attempt attempt = new Attempt(now, true);
        Attempt accepted = attempts.compute(actorId, (id, previous) -> previous != null
                && (previous.running() || now - previous.started() < 3_000) ? previous : attempt);
        if (accepted != attempt) throw ApiException.localized(HttpStatus.TOO_MANY_REQUESTS, "AI_BUSY", "error.ai.busy");
        return attempt;
    }

    private SourceText load(AiBookClassificationService.Source source, UUID id, Principal principal) throws Exception {
        try {
            if (source == AiBookClassificationService.Source.BOOK) {
                if (!books.exists(id)) throw ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found_short");
                BookFile before = currentBookFile(id);
                BookTextSampler.Sample sample = text.sample(before);
                BookFile after = currentBookFile(id);
                if (!sameBookFile(before, after)) {
                    throw ApiException.localizedConflict("AI_SOURCE_CHANGED", "error.ai.source_changed.knowledge");
                }
                return new SourceText(sample, before.fingerprint(),
                        "BOOK:" + before.id() + ":" + before.fingerprint() + ":" + before.status());
            }

            BookUpload before = readyUpload(id, principal);
            BookTextSampler.Sample sample = uploads.sampleText(id, principal);
            BookUpload after = readyUpload(id, principal);
            if (!sameUploadVersion(before, after)) {
                throw ApiException.localizedConflict("AI_SOURCE_CHANGED", "error.ai.source_changed.knowledge_upload");
            }
            return new SourceText(sample, after.fingerprint(), uploadVersion(after));
        } catch (ApiException exception) {
            throw exception;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw exception;
        } catch (Exception exception) {
            throw ApiException.localized(HttpStatus.UNPROCESSABLE_ENTITY, "AI_SOURCE_UNREADABLE", "error.ai.source_unreadable");
        }
    }

    private BookFile currentBookFile(UUID id) {
        return books.findPreferredFile(id)
                .filter(candidate -> candidate.bookId().equals(id) && candidate.status() == BookFileStatus.AVAILABLE)
                .orElseThrow(() -> ApiException.localizedNotFound("BOOK_FILE_NOT_FOUND", "error.catalog.book_file_readable_not_found"));
    }

    private boolean sameBookFile(BookFile left, BookFile right) {
        return left.id().equals(right.id()) && left.status() == right.status()
                && left.fingerprint().equals(right.fingerprint());
    }

    private BookUpload readyUpload(UUID id, Principal principal) {
        BookUpload upload = uploads.get(id, principal);
        if (upload.status() != BookUploadStatus.READY_FOR_REVIEW) {
            throw ApiException.localizedConflict("UPLOAD_STATE", "error.ai.upload_state_invalid");
        }
        return upload;
    }

    private boolean sameUploadVersion(BookUpload left, BookUpload right) {
        return left.status() == right.status() && left.status() == BookUploadStatus.READY_FOR_REVIEW
                && java.util.Objects.equals(left.fingerprint(), right.fingerprint())
                && java.util.Objects.equals(left.expiresAt(), right.expiresAt());
    }

    private String uploadVersion(BookUpload upload) {
        return "UPLOAD:" + upload.fingerprint() + ":" + upload.status() + ":" + upload.expiresAt();
    }
}
