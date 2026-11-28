package com.elexvx.humite.filemanagement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.catalog.BookFileStatus;
import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookMetadataRepository;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.filemanagement.FileOperationRepository.ExecutionRecord;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.i18n.LocaleContext;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.context.i18n.SimpleLocaleContext;

class FileTransactionExecutorWorkerI18nTest {
    @TempDir
    Path tempDir;

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void workerThreadResolvesUserPreferenceThenSiteDefaultThenZhCnAndCleansUpContext() {
        LocaleContextHolder.resetLocaleContext();
        UUID opId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        UUID fileId = UUID.randomUUID();

        FileOperationRepository operations = mock(FileOperationRepository.class);
        BookRepository books = mock(BookRepository.class);
        when(books.findFile(fileId)).thenReturn(Optional.empty());

        UserRepository users = mock(UserRepository.class);
        when(users.findById(userId)).thenReturn(Optional.of(new HumiteUser(
                userId, "alice", "Alice", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null, "en")));

        SiteSettingsService siteSettings = mock(SiteSettingsService.class);
        when(siteSettings.current()).thenReturn(settings("zh-CN"));

        FileTransactionExecutor executor = new FileTransactionExecutor(
                operations, books, mock(LibraryRootRepository.class), mock(RecycleBinRepository.class),
                mock(FileVersionRepository.class), mock(FileLeaseRepository.class), new FileFingerprints(),
                new FileInspector(), mock(MetadataWriteService.class), mock(AuditService.class),
                defaultProperties(), new PathPolicy(),
                provider(HumiteMessages.defaultInstance()), provider(users), provider(siteSettings));

        ExecutionRecord record = new ExecutionRecord(opId, userId, FileOperationType.RENAME, fileId,
                null, null, UUID.randomUUID(), UUID.randomUUID(), "a.epub", "b.epub", "sha256:fp");

        executor.execute(record);
        verify(operations).fail(opId, "BOOK_FILE_MISSING", "Book file record does not exist in the database");
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();

        UUID opSiteEn = UUID.randomUUID();
        when(users.findById(userId)).thenReturn(Optional.of(new HumiteUser(
                userId, "alice", "Alice", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null, null)));
        when(siteSettings.current()).thenReturn(settings("en"));

        executor.execute(new ExecutionRecord(opSiteEn, userId, FileOperationType.RENAME, fileId,
                null, null, UUID.randomUUID(), UUID.randomUUID(), "a.epub", "b.epub", "sha256:fp"));
        verify(operations).fail(opSiteEn, "BOOK_FILE_MISSING", "Book file record does not exist in the database");
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();

        UUID opFallbackZh = UUID.randomUUID();
        when(users.findById(userId)).thenThrow(new IllegalStateException("db down"));
        when(siteSettings.current()).thenThrow(new IllegalStateException("settings down"));

        executor.execute(new ExecutionRecord(opFallbackZh, userId, FileOperationType.RENAME, fileId,
                null, null, UUID.randomUUID(), UUID.randomUUID(), "a.epub", "b.epub", "sha256:fp"));
        verify(operations).fail(opFallbackZh, "BOOK_FILE_MISSING", "数据库中的文件记录不存在");
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();
    }

    @Test
    void workerThreadBindsLocaleForDownstreamMetadataWritersAndFileInspector() throws Exception {
        LocaleContextHolder.resetLocaleContext();
        Path rootDir = tempDir.toRealPath();
        Path pdfPath = rootDir.resolve("encrypted.pdf");
        try (PDDocument pdf = new PDDocument()) {
            pdf.addPage(new PDPage());
            pdf.protect(new StandardProtectionPolicy("owner", "", new AccessPermission()));
            pdf.save(pdfPath.toFile());
        }
        String fp = new FileFingerprints().sha256(pdfPath);

        UUID opId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        UUID fileId = UUID.randomUUID();
        UUID bookId = UUID.randomUUID();
        UUID rootId = UUID.randomUUID();

        FileOperationRepository operations = mock(FileOperationRepository.class);
        BookRepository books = mock(BookRepository.class);
        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        FileLeaseRepository leases = mock(FileLeaseRepository.class);
        BookMetadataRepository metadataRepo = mock(BookMetadataRepository.class);
        when(metadataRepo.find(bookId)).thenReturn(Optional.of(mock(BookMetadataRepository.BookMetadata.class)));

        BookFile bookFile = new BookFile(fileId, bookId, rootId, "encrypted.pdf", BookFormat.PDF,
                BookFileStatus.OPERATING, Files.size(pdfPath), OffsetDateTime.now(), fp, false, false, false);
        when(books.findFile(fileId)).thenReturn(Optional.of(bookFile));
        when(roots.findById(rootId)).thenReturn(Optional.of(new LibraryRoot(
                rootId, "main", rootDir.toString(), rootDir.toString(),
                LibraryRoot.RootStatus.ONLINE, true, true, true, true, 10_000L, OffsetDateTime.now(), null)));
        when(leases.tryAcquireWrite(eq(fileId), anyString(), any()))
                .thenReturn(Optional.of(new FileLeaseRepository.Lease(fileId, "op")));

        UserRepository users = mock(UserRepository.class);
        when(users.findById(userId)).thenReturn(Optional.of(new HumiteUser(
                userId, "alice", "Alice", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null, "en")));

        MetadataWriteService metadataWriter = new MetadataWriteService(
                metadataRepo, new FileFingerprints(), new FileInspector(),
                new EpubMetadataWriter(), new PdfMetadataWriter(),
                mock(FileVersionRepository.class), defaultProperties());

        FileTransactionExecutor executor = new FileTransactionExecutor(
                operations, books, roots, mock(RecycleBinRepository.class),
                mock(FileVersionRepository.class), leases, new FileFingerprints(),
                new FileInspector(), metadataWriter, mock(AuditService.class),
                defaultProperties(), new PathPolicy(),
                provider(HumiteMessages.defaultInstance()), provider(users), provider(null));

        executor.execute(new ExecutionRecord(opId, userId, FileOperationType.WRITE_METADATA, fileId,
                null, null, rootId, rootId, "encrypted.pdf", "encrypted.pdf", fp));

        verify(operations).fail(opId, "FILE_OPERATION_FAILED",
                "Protected, corrupted, or signed files cannot be written back");
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();
    }

    @Test
    void workerThreadDoesNotLeakLocaleWhenFindFileThrows() {
        LocaleContextHolder.resetLocaleContext();
        UUID enOpId = UUID.randomUUID();
        UUID enUserId = UUID.randomUUID();
        UUID enFileId = UUID.randomUUID();
        UUID zhOpId = UUID.randomUUID();
        UUID zhUserId = UUID.randomUUID();
        UUID zhFileId = UUID.randomUUID();

        FileOperationRepository operations = mock(FileOperationRepository.class);
        BookRepository books = mock(BookRepository.class);
        when(books.findFile(enFileId)).thenThrow(new RuntimeException("db connection lost"));
        when(books.findFile(zhFileId)).thenReturn(Optional.empty());

        UserRepository users = mock(UserRepository.class);
        when(users.findById(enUserId)).thenReturn(Optional.of(new HumiteUser(
                enUserId, "alice", "Alice", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null, "en")));
        when(users.findById(zhUserId)).thenReturn(Optional.of(new HumiteUser(
                zhUserId, "bob", "Bob", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null, "zh-CN")));

        SiteSettingsService siteSettings = mock(SiteSettingsService.class);
        when(siteSettings.current()).thenReturn(settings("zh-CN"));

        FileTransactionExecutor executor = new FileTransactionExecutor(
                operations, books, mock(LibraryRootRepository.class), mock(RecycleBinRepository.class),
                mock(FileVersionRepository.class), mock(FileLeaseRepository.class), new FileFingerprints(),
                new FileInspector(), mock(MetadataWriteService.class), mock(AuditService.class),
                defaultProperties(), new PathPolicy(),
                provider(HumiteMessages.defaultInstance()), provider(users), provider(siteSettings));

        ExecutionRecord enRecord = new ExecutionRecord(enOpId, enUserId, FileOperationType.RENAME, enFileId,
                null, null, UUID.randomUUID(), UUID.randomUUID(), "a.epub", "b.epub", "sha256:fp");
        try {
            executor.execute(enRecord);
        } catch (RuntimeException ignored) {
            // Verify no ThreadLocal leak even if an exception occurs before/during findFile.
        }
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();

        ExecutionRecord zhRecord = new ExecutionRecord(zhOpId, zhUserId, FileOperationType.RENAME, zhFileId,
                null, null, UUID.randomUUID(), UUID.randomUUID(), "c.epub", "d.epub", "sha256:fp");
        executor.execute(zhRecord);

        verify(operations).fail(zhOpId, "BOOK_FILE_MISSING", "数据库中的文件记录不存在");
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();
    }

    @Test
    void workerThreadDoesNotLeakLocaleWhenLeaseReleaseThrows() {
        LocaleContextHolder.resetLocaleContext();
        UUID enOpId = UUID.randomUUID();
        UUID enUserId = UUID.randomUUID();
        UUID enFileId = UUID.randomUUID();
        UUID enBookId = UUID.randomUUID();
        UUID enRootId = UUID.randomUUID();
        UUID zhOpId = UUID.randomUUID();
        UUID zhUserId = UUID.randomUUID();
        UUID zhFileId = UUID.randomUUID();

        FileOperationRepository operations = mock(FileOperationRepository.class);
        BookRepository books = mock(BookRepository.class);
        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        FileLeaseRepository leases = mock(FileLeaseRepository.class);

        BookFile enBookFile = new BookFile(enFileId, enBookId, enRootId, "a.epub", BookFormat.EPUB,
                BookFileStatus.OPERATING, 128L, OffsetDateTime.now(), "sha256:fp", false, false, false);
        when(books.findFile(enFileId)).thenReturn(Optional.of(enBookFile));
        when(books.findFile(zhFileId)).thenReturn(Optional.empty());
        when(roots.findById(enRootId)).thenReturn(Optional.empty());

        FileLeaseRepository.Lease enLease = new FileLeaseRepository.Lease(enFileId, "op-en");
        when(leases.tryAcquireWrite(eq(enFileId), anyString(), any())).thenReturn(Optional.of(enLease));
        doThrow(new RuntimeException("db delete failed")).when(leases).release(enLease);

        UserRepository users = mock(UserRepository.class);
        when(users.findById(enUserId)).thenReturn(Optional.of(new HumiteUser(
                enUserId, "alice", "Alice", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null, "en")));
        when(users.findById(zhUserId)).thenReturn(Optional.of(new HumiteUser(
                zhUserId, "bob", "Bob", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null, "zh-CN")));

        SiteSettingsService siteSettings = mock(SiteSettingsService.class);
        when(siteSettings.current()).thenReturn(settings("zh-CN"));

        FileTransactionExecutor executor = new FileTransactionExecutor(
                operations, books, roots, mock(RecycleBinRepository.class),
                mock(FileVersionRepository.class), leases, new FileFingerprints(),
                new FileInspector(), mock(MetadataWriteService.class), mock(AuditService.class),
                defaultProperties(), new PathPolicy(),
                provider(HumiteMessages.defaultInstance()), provider(users), provider(siteSettings));

        ExecutionRecord enRecord = new ExecutionRecord(enOpId, enUserId, FileOperationType.RENAME, enFileId,
                null, null, enRootId, enRootId, "a.epub", "b.epub", "sha256:fp");
        assertThatThrownBy(() -> executor.execute(enRecord))
                .isInstanceOf(RuntimeException.class)
                .hasMessage("db delete failed");

        verify(leases).release(enLease);
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();

        ExecutionRecord zhRecord = new ExecutionRecord(zhOpId, zhUserId, FileOperationType.RENAME, zhFileId,
                null, null, UUID.randomUUID(), UUID.randomUUID(), "c.epub", "d.epub", "sha256:fp");
        executor.execute(zhRecord);

        verify(operations).fail(zhOpId, "BOOK_FILE_MISSING", "数据库中的文件记录不存在");
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();
    }

    @Test
    void workerThreadBindsTargetLocaleWhenExistingContextHasNullLocaleAndRestoresPreviousContext() throws Exception {
        Path rootDir = tempDir.toRealPath();
        Path pdfPath = rootDir.resolve("encrypted-null-context.pdf");
        try (PDDocument pdf = new PDDocument()) {
            pdf.addPage(new PDPage());
            pdf.protect(new StandardProtectionPolicy("owner", "", new AccessPermission()));
            pdf.save(pdfPath.toFile());
        }
        String fp = new FileFingerprints().sha256(pdfPath);

        UUID opId = UUID.randomUUID();
        UUID userId = UUID.randomUUID();
        UUID fileId = UUID.randomUUID();
        UUID bookId = UUID.randomUUID();
        UUID rootId = UUID.randomUUID();

        FileOperationRepository operations = mock(FileOperationRepository.class);
        BookRepository books = mock(BookRepository.class);
        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        FileLeaseRepository leases = mock(FileLeaseRepository.class);
        BookMetadataRepository metadataRepo = mock(BookMetadataRepository.class);
        when(metadataRepo.find(bookId)).thenReturn(Optional.of(mock(BookMetadataRepository.BookMetadata.class)));

        BookFile bookFile = new BookFile(fileId, bookId, rootId, "encrypted-null-context.pdf", BookFormat.PDF,
                BookFileStatus.OPERATING, Files.size(pdfPath), OffsetDateTime.now(), fp, false, false, false);
        when(books.findFile(fileId)).thenReturn(Optional.of(bookFile));
        when(roots.findById(rootId)).thenReturn(Optional.of(new LibraryRoot(
                rootId, "main", rootDir.toString(), rootDir.toString(),
                LibraryRoot.RootStatus.ONLINE, true, true, true, true, 10_000L, OffsetDateTime.now(), null)));
        when(leases.tryAcquireWrite(eq(fileId), anyString(), any()))
                .thenReturn(Optional.of(new FileLeaseRepository.Lease(fileId, "op")));

        UserRepository users = mock(UserRepository.class);
        when(users.findById(userId)).thenReturn(Optional.of(new HumiteUser(
                userId, "alice", "Alice", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null, "en")));

        MetadataWriteService metadataWriter = new MetadataWriteService(
                metadataRepo, new FileFingerprints(), new FileInspector(),
                new EpubMetadataWriter(), new PdfMetadataWriter(),
                mock(FileVersionRepository.class), defaultProperties());

        FileTransactionExecutor executor = new FileTransactionExecutor(
                operations, books, roots, mock(RecycleBinRepository.class),
                mock(FileVersionRepository.class), leases, new FileFingerprints(),
                new FileInspector(), metadataWriter, mock(AuditService.class),
                defaultProperties(), new PathPolicy(),
                provider(HumiteMessages.defaultInstance()), provider(users), provider(null));

        LocaleContext previousContext = new SimpleLocaleContext(null);
        LocaleContextHolder.setLocaleContext(previousContext);
        try {
            executor.execute(new ExecutionRecord(opId, userId, FileOperationType.WRITE_METADATA, fileId,
                    null, null, rootId, rootId, "encrypted-null-context.pdf", "encrypted-null-context.pdf", fp));

            verify(operations).fail(opId, "FILE_OPERATION_FAILED",
                    "Protected, corrupted, or signed files cannot be written back");
            assertThat(LocaleContextHolder.getLocaleContext()).isSameAs(previousContext);
            assertThat(LocaleContextHolder.getLocaleContext().getLocale()).isNull();
        } finally {
            LocaleContextHolder.resetLocaleContext();
        }
    }

    private static SiteSettingsService.Settings settings(String defaultLanguage) {
        return new SiteSettingsService.Settings(
                "Humite", "Tagline", "Desc", "Books", "", false, false,
                "", "", "", "admin@example.com", defaultLanguage);
    }

    private static HumiteProperties defaultProperties() {
        return new HumiteProperties(null, null, null, null, null, null, null, null, null, null, null);
    }

    private static <T> ObjectProvider<T> provider(T value) {
        @SuppressWarnings("unchecked")
        ObjectProvider<T> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(value);
        return provider;
    }
}
