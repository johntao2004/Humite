package com.elexvx.humite.filemanagement;

import com.elexvx.humite.catalog.BookFileStatus;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.filemanagement.FileOperationModels.ExecuteRequest;
import java.security.Principal;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Keeps physical names and bibliography in the caller's metadata transaction. */
@Service
public class BookTitleFileService {
    private final BookRepository books;
    private final FileOperationService files;
    private final FileOperationRepository operations;
    private final FileTransactionExecutor executor;
    private final PathPolicy paths;

    public BookTitleFileService(BookRepository books, FileOperationService files, FileOperationRepository operations,
                               FileTransactionExecutor executor, PathPolicy paths) {
        this.books = books; this.files = files; this.operations = operations; this.executor = executor; this.paths = paths;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void synchronize(UUID bookId, String title, Principal principal) {
        synchronize(bookId, title, principal, false);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void synchronize(UUID bookId, String title, Principal principal, boolean skipRenameOnConflict) {
        for (var file : books.findActiveFiles(bookId)) {
            String target = BookTitleFilename.inDirectory(file.relativePath(), title, file.format(), paths);
            if (target.equals(file.relativePath())) continue;
            if (file.status() != BookFileStatus.AVAILABLE) {
                if (skipRenameOnConflict) continue;
                throw ApiException.localizedConflict("BOOK_FILE_UNAVAILABLE", "error.title_sync.file_unavailable");
            }
            // Reuse the permission, fingerprint, root, collision and idempotency checks of explicit file operations.
            String filename = target.substring(target.lastIndexOf('/') + 1);
            // The rename API expects a stem; titles ending in .pdf/.epub are literal title text here.
            String stem = filename.substring(0, filename.length() - file.format().name().length() - 1);
            var preview = files.previewTitleRename(file, stem, principal);
            if (!preview.conflicts().isEmpty()) {
                if (skipRenameOnConflict) continue;
                var conflict = preview.conflicts().getFirst();
                throw ApiException.localizedConflict(
                        conflict.code(), "error.title_sync.conflict", conflict.message());
            }
            var operation = files.execute(new ExecuteRequest(preview.previewToken(), preview.expectedFingerprint()),
                    "title-sync-" + UUID.randomUUID(), principal);
            if (operation.status() == FileOperationStatus.PLANNED) {
                var execution = operations.claim(operation.id()).orElseThrow(() ->
                        ApiException.localizedConflict("BOOK_FILE_BUSY", "error.title_sync.file_busy"));
                executor.execute(execution);
                operation = operations.find(operation.id()).orElseThrow();
            }
            if (operation.status() != FileOperationStatus.SUCCEEDED) {
                throw ApiException.localizedConflict(
                        operation.errorCode() == null ? "TITLE_SYNC_FAILED" : operation.errorCode(),
                        "error.title_sync.failed",
                        operation.errorDetail());
            }
        }
    }
}
