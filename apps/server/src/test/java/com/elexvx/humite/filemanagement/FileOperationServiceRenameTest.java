package com.elexvx.humite.filemanagement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.catalog.BookFileStatus;
import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.filemanagement.FileOperationModels.ExecuteRequest;
import com.elexvx.humite.filemanagement.FileOperationModels.Operation;
import com.elexvx.humite.filemanagement.FileOperationRepository.ExecutionRecord;
import com.elexvx.humite.filemanagement.FileOperationRepository.PreviewRecord;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRoot.RootStatus;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class FileOperationServiceRenameTest {
    @TempDir
    Path libraryRoot;

    private final BookRepository books = mock(BookRepository.class);
    private final LibraryRootRepository roots = mock(LibraryRootRepository.class);
    private final UserRepository users = mock(UserRepository.class);
    private final FileOperationRepository operations = mock(FileOperationRepository.class);
    private final FileTransactionExecutor executor = mock(FileTransactionExecutor.class);
    private final RolePermissionService permissions = mock(RolePermissionService.class);
    private final FileFingerprints fingerprints = new FileFingerprints();
    private final FileOperationService service = new FileOperationService(
            books, roots, users, operations, new PathPolicy(), fingerprints,
            mock(FileLeaseRepository.class), mock(RecycleBinRepository.class),
            mock(FileVersionRepository.class), permissions, executor);

    private final UUID actorId = UUID.randomUUID();
    private final UUID fileId = UUID.randomUUID();
    private final UUID rootId = UUID.randomUUID();
    private final Principal actor = () -> "owner";
    private String fingerprint;

    @BeforeEach
    void setUp() throws Exception {
        Path source = libraryRoot.resolve("Author/OldTitle.epub");
        Files.createDirectories(source.getParent());
        Files.writeString(source, "book-bytes");
        fingerprint = fingerprints.sha256(source);
        var file = new BookFile(fileId, UUID.randomUUID(), rootId, "Author/OldTitle.epub", BookFormat.EPUB,
                BookFileStatus.AVAILABLE, Files.size(source), OffsetDateTime.now(), fingerprint, false, false, false);
        var root = new LibraryRoot(rootId, "主书库", libraryRoot.toString(), libraryRoot.toRealPath().toString(),
                RootStatus.ONLINE, true, true, true, true, null, OffsetDateTime.now(), null);
        when(users.findByUsername("owner")).thenReturn(Optional.of(new HumiteUser(
                actorId, "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null)));
        when(books.findFile(fileId)).thenReturn(Optional.of(file));
        when(roots.findById(rootId)).thenReturn(Optional.of(root));
    }

    @Test
    void executesRenameSynchronouslyWithoutWaitingForBackgroundWorker() {
        UUID token = UUID.randomUUID();
        UUID opId = UUID.randomUUID();
        var preview = new PreviewRecord(token, actorId, FileOperationType.RENAME, fileId, null, null, rootId, rootId,
                "主书库/Author/OldTitle.epub", "主书库/Author/NewTitle.epub", fingerprint, 0,
                "[]", "[]", OffsetDateTime.now().plusMinutes(5));
        var planned = new Operation(opId, FileOperationType.RENAME, FileOperationStatus.PLANNED,
                preview.sourcePath(), preview.targetPath(), OffsetDateTime.now(), "VALIDATING", null, null);
        var succeeded = new Operation(opId, FileOperationType.RENAME, FileOperationStatus.SUCCEEDED,
                preview.sourcePath(), preview.targetPath(), OffsetDateTime.now(), "COMPLETE", null, null);
        var execution = new ExecutionRecord(opId, actorId, FileOperationType.RENAME, fileId, null, null,
                rootId, rootId, preview.sourcePath(), preview.targetPath(), fingerprint);

        when(operations.findPreview(token)).thenReturn(Optional.of(preview));
        when(operations.create(actorId, "rename-key", preview)).thenReturn(planned);
        when(operations.claim(opId)).thenReturn(Optional.of(execution));
        when(operations.find(opId)).thenReturn(Optional.of(succeeded));

        Operation result = service.execute(new ExecuteRequest(token, fingerprint), "rename-key", actor);

        assertThat(result.status()).isEqualTo(FileOperationStatus.SUCCEEDED);
        verify(operations).claim(opId);
        verify(executor).execute(execution);
    }

    @Test
    void keepsNonRenameOperationsQueuedForWorker() {
        UUID token = UUID.randomUUID();
        UUID opId = UUID.randomUUID();
        var preview = new PreviewRecord(token, actorId, FileOperationType.TRASH, fileId, null, null, rootId, rootId,
                "主书库/Author/OldTitle.epub", null, fingerprint, 0,
                "[]", "[]", OffsetDateTime.now().plusMinutes(5));
        var planned = new Operation(opId, FileOperationType.TRASH, FileOperationStatus.PLANNED,
                preview.sourcePath(), null, OffsetDateTime.now(), "VALIDATING", null, null);

        when(operations.findPreview(token)).thenReturn(Optional.of(preview));
        when(operations.create(actorId, "trash-key", preview)).thenReturn(planned);

        Operation result = service.execute(new ExecuteRequest(token, fingerprint), "trash-key", actor);

        assertThat(result.status()).isEqualTo(FileOperationStatus.PLANNED);
        verify(operations, never()).claim(any());
        verify(executor, never()).execute(any());
    }
}
