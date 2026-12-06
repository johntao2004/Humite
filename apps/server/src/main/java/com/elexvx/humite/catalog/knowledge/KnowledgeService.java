package com.elexvx.humite.catalog.knowledge;

import com.elexvx.humite.ai.AiMetadataService;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
import java.security.Principal;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
// 采样后调用 AI，保存前再次比较文件身份与指纹，防止把旧正文结果附到新文件。
// Calls AI on sampled text and rechecks file identity/fingerprint before saving results against potentially changed content.
public class KnowledgeService {
    private final BookRepository books;
    private final KnowledgeRepository knowledge;
    private final KnowledgeTextGateway text;
    private final AiMetadataService ai;
    private final KnowledgeDraftService drafts;
    private final RolePermissionService permissions;
    @Autowired
    public KnowledgeService(BookRepository books, KnowledgeRepository knowledge, KnowledgeTextGateway text,
                            AiMetadataService ai, KnowledgeDraftService drafts,
                            ObjectProvider<RolePermissionService> permissions) {
        this.books = books; this.knowledge = knowledge; this.text = text; this.ai = ai; this.drafts = drafts;
        this.permissions = permissions == null ? null : permissions.getIfAvailable();
    }
    public KnowledgeService(BookRepository books, KnowledgeRepository knowledge, KnowledgeTextGateway text,
                            AiMetadataService ai, KnowledgeDraftService drafts) {
        this(books, knowledge, text, ai, drafts, null);
    }
    public KnowledgeService(BookRepository books, KnowledgeRepository knowledge, KnowledgeTextGateway text, AiMetadataService ai) {
        this(books, knowledge, text, ai, null, null);
    }
    public List<KnowledgeRepository.KnowledgeBook> list() { return knowledge.list(); }

    public List<KnowledgeRepository.KnowledgeBook> list(Principal principal) {
        if (principal == null && permissions != null && !permissions.snapshot(null).grants().contains("knowledge.view")) {
            throw ApiException.localizedForbidden("PERMISSION_DENIED", "error.security.permission_denied");
        }
        return principal == null ? knowledge.listPublic() : knowledge.list();
    }
    public void generate(UUID bookId) {
        if (!ai.hasAvailableProvider(null)) {
            throw ApiException.localizedBadRequest("AI_UNAVAILABLE", "error.ai.knowledge_unavailable");
        }
        var file = books.findPreferredFile(bookId)
                .orElseThrow(() -> ApiException.localizedNotFound("BOOK_FILE_NOT_FOUND", "error.catalog.book_file_unavailable"));
        var operation = knowledge.claim(file);
        try {
            var sample = text.sample(file);
            if (sample.passages().isEmpty()) {
                throw ApiException.localizedBadRequest("KNOWLEDGE_NO_TEXT", "error.knowledge.no_text");
            }
            var result = ai.extractKnowledge(sample.passages().stream().map(p -> new AiMetadataService.KnowledgePassage(p.locator(), p.text())).toList());
            var current = books.findPreferredFile(bookId)
                    .orElseThrow(() -> ApiException.localizedNotFound("BOOK_FILE_NOT_FOUND", "error.catalog.book_file_unavailable"));
            if (!current.id().equals(file.id()) || !current.fingerprint().equals(file.fingerprint())) {
                throw ApiException.localizedConflict("KNOWLEDGE_SOURCE_CHANGED", "error.knowledge.book_changed");
            }
            if (drafts == null) knowledge.complete(bookId, operation, result.providerId(), sample.passages().size(), sample.totalSections(), result.points());
            else drafts.completeGenerated(bookId, operation, result.providerId(), sample.passages().size(), sample.totalSections(), result.points());
        } catch (ApiException exception) {
            knowledge.fail(bookId, operation); throw exception;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            knowledge.fail(bookId, operation);
            throw ApiException.localized(HttpStatus.SERVICE_UNAVAILABLE, "KNOWLEDGE_GENERATION_INTERRUPTED", "error.knowledge.interrupted");
        } catch (Exception exception) {
            knowledge.fail(bookId, operation);
            throw ApiException.localizedBadRequest("KNOWLEDGE_GENERATION_FAILED", "error.knowledge.failed");
        }
    }
}
