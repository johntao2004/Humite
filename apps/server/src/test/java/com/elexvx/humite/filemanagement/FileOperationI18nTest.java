package com.elexvx.humite.filemanagement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.catalog.BookFileStatus;
import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.filemanagement.FileOperationModels.FileConflict;
import com.elexvx.humite.filemanagement.FileOperationModels.Preview;
import com.elexvx.humite.filemanagement.FileOperationModels.PreviewRequest;
import com.elexvx.humite.filemanagement.infrastructure.BookBibliographyReader;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
import com.elexvx.humite.filemanagement.infrastructure.LibraryLocationProbe;
import com.elexvx.humite.filemanagement.infrastructure.PrivateContentStore;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.encryption.AccessPermission;
import org.apache.pdfbox.pdmodel.encryption.StandardProtectionPolicy;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.destination.PDPageFitDestination;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDDocumentOutline;
import org.apache.pdfbox.pdmodel.interactive.documentnavigation.outline.PDOutlineItem;
import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.jooq.tools.jdbc.MockConnection;
import org.jooq.tools.jdbc.MockResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class FileOperationI18nTest {
    private static final UUID USER_ID = UUID.fromString("00000000-0000-0000-0000-000000000501");
    private static final UUID BOOK_ID = UUID.fromString("00000000-0000-0000-0000-000000000502");
    private static final UUID FILE_ID = UUID.fromString("00000000-0000-0000-0000-000000000503");
    private static final UUID ROOT_ID = UUID.fromString("00000000-0000-0000-0000-000000000504");
    private static final Principal OWNER = () -> "owner";

    @TempDir
    Path tempDir;

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void fileOperationServicePreviewLocalizesConflictsAndWarningsInZhCnAndEn() throws Exception {
        Path rootDir = tempDir.toRealPath();
        Path filePath = rootDir.resolve("Author/Book.epub");
        Files.createDirectories(filePath.getParent());
        Files.writeString(filePath, "book-content");
        String fp = new FileFingerprints().sha256(filePath);

        UserRepository users = mock(UserRepository.class);
        when(users.findByUsername("owner")).thenReturn(Optional.of(new HumiteUser(
                USER_ID, "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null)));

        BookRepository books = mock(BookRepository.class);
        BookFile file = new BookFile(FILE_ID, BOOK_ID, ROOT_ID, "Author/Book.epub", BookFormat.EPUB,
                BookFileStatus.AVAILABLE, Files.size(filePath), OffsetDateTime.now(), fp, true, false, false);
        when(books.findFile(FILE_ID)).thenReturn(Optional.of(file));

        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        when(roots.findById(ROOT_ID)).thenReturn(Optional.of(new LibraryRoot(
                ROOT_ID, "main", rootDir.toString(), rootDir.toString(),
                LibraryRoot.RootStatus.ONLINE, true, false, false, false, 10_000L, OffsetDateTime.now(), null)));

        FileLeaseRepository leases = mock(FileLeaseRepository.class);
        when(leases.hasActiveReadLease(FILE_ID)).thenReturn(true);

        FileOperationRepository operations = mock(FileOperationRepository.class);
        when(operations.savePreview(any(), any(), any(), any(), any(), any(), any(), any(), anyLong(), any(), any(), any(), any()))
                .thenAnswer(inv -> new Preview(
                        UUID.randomUUID(), inv.getArgument(1), inv.getArgument(5), inv.getArgument(6),
                        inv.getArgument(8), inv.getArgument(7), OffsetDateTime.now().plusMinutes(10),
                        inv.getArgument(9), inv.getArgument(10)));

        FileOperationService service = new FileOperationService(
                books, roots, users, operations, new PathPolicy(), new FileFingerprints(),
                leases, mock(RecycleBinRepository.class), mock(FileVersionRepository.class),
                mock(RolePermissionService.class));

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        Preview zhPreview = service.preview(new PreviewRequest(
                FILE_ID, FileOperationType.WRITE_METADATA, null, null, fp, null, null), OWNER);
        assertThat(zhPreview.conflicts()).extracting(FileConflict::message)
                .contains("源书库当前为只读。", "加密、DRM 或带数字签名的文件禁止写回。");
        assertThat(zhPreview.warnings()).contains(
                "这本书正在被阅读；Worker 会等待读取租约释放，超时后安全失败。",
                "写回前会保存当前文件版本，可在保留期内预览并恢复。");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        Preview enPreview = service.preview(new PreviewRequest(
                FILE_ID, FileOperationType.WRITE_METADATA, null, null, fp, null, null), OWNER);
        assertThat(enPreview.conflicts()).extracting(FileConflict::message)
                .contains("Source library root is currently read-only.",
                        "Encrypted, DRM-protected, or digitally signed files cannot be written back.");
        assertThat(enPreview.warnings()).contains(
                "This book is currently being read; the worker will wait for the read lease to be released and fail safely on timeout.",
                "A snapshot of the current file will be saved before writeback and can be previewed and restored during retention.");
    }

    @Test
    void pathPolicyRenameTargetBookTitleAndControllersLocalizeBilingually() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        PathPolicy pathPolicy = new PathPolicy();

        ApiException unsafe = assertThrows(ApiException.class, () -> pathPolicy.normalizeRelative("../escape.epub"));
        assertEquals("UNSAFE_PATH", unsafe.code());
        assertEquals("路径不能越过书库根目录。",
                messages.get(Locale.SIMPLIFIED_CHINESE, unsafe.messageKey(), unsafe.messageArgs()));
        assertEquals("Path cannot escape the library root.",
                messages.get(Locale.ENGLISH, unsafe.messageKey(), unsafe.messageArgs()));

        BookFile epub = new BookFile(FILE_ID, BOOK_ID, ROOT_ID, "Author/Book.epub", BookFormat.EPUB,
                BookFileStatus.AVAILABLE, 100L, OffsetDateTime.now(), "sha256:fp", false, false, false);
        ApiException extMismatch = assertThrows(ApiException.class,
                () -> RenameTargetPath.resolve(epub, "Book.pdf", pathPolicy));
        assertEquals("FORMAT_EXTENSION_MISMATCH", extMismatch.code());
        assertEquals("扩展名由原文件格式自动保留为 .epub，无需填写扩展名。",
                messages.get(Locale.SIMPLIFIED_CHINESE, extMismatch.messageKey(), extMismatch.messageArgs()));
        assertEquals("The extension .epub is preserved automatically from the original format; omit the extension.",
                messages.get(Locale.ENGLISH, extMismatch.messageKey(), extMismatch.messageArgs()));

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        assertEquals("未命名", BookTitleFilename.segment("   "));
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        assertEquals("Untitled", BookTitleFilename.segment("   "));
        assertEquals("Untitled", BookTitleFilename.segment("   ", Locale.ENGLISH));
        assertEquals("未命名", BookTitleFilename.segment("   ", Locale.SIMPLIFIED_CHINESE));

        FileOperationRepository opRepo = mock(FileOperationRepository.class);
        when(opRepo.find(any())).thenReturn(Optional.empty());
        FileOperationController opController = new FileOperationController(mock(FileOperationService.class), opRepo);
        FileTaskHistoryController taskController = new FileTaskHistoryController(mock(FileTaskHistoryService.class));

        MockMvc mvc = MockMvcBuilders.standaloneSetup(opController, taskController)
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        mvc.perform(get("/api/v1/file-operations/" + UUID.randomUUID())
                        .header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("OPERATION_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("文件任务不存在。"));

        mvc.perform(get("/api/v1/file-operations/" + UUID.randomUUID())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("OPERATION_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("File operation not found."));

        mvc.perform(get("/api/v1/file-task-history?page=-1&pageSize=10")
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_PAGE"))
                .andExpect(jsonPath("$.detail").value("Invalid pagination parameters. Use a valid page index and 1 to 100 items per page."));

        DSLContext busyDsl = DSL.using(new MockConnection(ctx -> {
            var factory = DSL.using(SQLDialect.POSTGRES);
            if (ctx.sql().contains("select exists")) {
                var field = DSL.field("exists", Boolean.class);
                var result = factory.newResult(field);
                result.add(factory.newRecord(field).values(true));
                return new MockResult[]{new MockResult(1, result)};
            }
            if (ctx.sql().contains("from file_operations")) {
                var idF = DSL.field("id", UUID.class);
                var typeF = DSL.field("operation_type", String.class);
                var statusF = DSL.field("status", String.class);
                var srcF = DSL.field("source_path", String.class);
                var stageF = DSL.field("stage", String.class);
                var cF = DSL.field("created_at", OffsetDateTime.class);
                var uF = DSL.field("updated_at", OffsetDateTime.class);
                var result = factory.newResult(idF, typeF, statusF, srcF, stageF, cF, uF);
                result.add(factory.newRecord(idF, typeF, statusF, srcF, stageF, cF, uF)
                        .values(UUID.randomUUID(), "RENAME", "SUCCEEDED", null, null,
                                OffsetDateTime.now(), OffsetDateTime.now()));
                return new MockResult[]{new MockResult(1, result)};
            }
            return new MockResult[0];
        }), SQLDialect.POSTGRES);

        FileLeaseRepository leaseRepo = new FileLeaseRepository(busyDsl);
        ApiException operating = assertThrows(ApiException.class,
                () -> leaseRepo.acquireRead(FILE_ID, "reader-1", java.time.Duration.ofMinutes(5)));
        assertEquals("FILE_OPERATING", operating.code());
        assertEquals("A write operation is running on this file. Please try reading again shortly.",
                messages.get(Locale.ENGLISH, operating.messageKey(), operating.messageArgs()));

        FileOperationTaskHistoryGateway gateway = new FileOperationTaskHistoryGateway(busyDsl);
        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        assertEquals("文件任务", gateway.page(10, 0).getFirst().title());
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        assertEquals("File Task", gateway.page(10, 0).getFirst().title());
    }

    @Test
    void bibliographyReaderLocationProbeAndKnowledgeGatewayLocalizeBilingually() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        Path rootDir = tempDir.toRealPath();
        Path pdfPath = rootDir.resolve("encrypted.pdf");
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage());
            doc.protect(new StandardProtectionPolicy("owner", "", new AccessPermission()));
            doc.save(pdfPath.toFile());
        }

        ApiException encrypted = assertThrows(ApiException.class,
                () -> new BookBibliographyReader().read(pdfPath, BookFormat.PDF));
        assertEquals("BIBLIOGRAPHY_PDF_ENCRYPTED", encrypted.code());
        assertEquals("PDF 已加密，无法读取补充资料。",
                messages.get(Locale.SIMPLIFIED_CHINESE, encrypted.messageKey(), encrypted.messageArgs()));
        assertEquals("PDF is encrypted and supplementary bibliography data cannot be read.",
                messages.get(Locale.ENGLISH, encrypted.messageKey(), encrypted.messageArgs()));

        try (PDDocument doc = new PDDocument()) {
            PDDocumentOutline outline = new PDDocumentOutline();
            doc.getDocumentCatalog().setDocumentOutline(outline);
            for (int i = 0; i < 12; i++) doc.addPage(new PDPage());
            for (int i = 1; i <= 10; i++) {
                PDOutlineItem item = new PDOutlineItem();
                item.setTitle(String.valueOf(i));
                PDPageFitDestination dest = new PDPageFitDestination();
                dest.setPage(doc.getPage(i));
                item.setDestination(dest);
                outline.addLast(item);
            }
            LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
            assertThat(new BookBibliographyReader().pdfContents(doc)).startsWith("第 1 页\n第 2 页");
            LocaleContextHolder.setLocale(Locale.ENGLISH);
            assertThat(new BookBibliographyReader().pdfContents(doc)).startsWith("Page 1\nPage 2");
        }

        PrivateContentStore store = new PrivateContentStore(rootDir.resolve("content").toString(), "", "");
        LibraryLocationProbe probe = new LibraryLocationProbe(rootDir.toString(), store);
        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        IllegalArgumentException zhProbeErr = assertThrows(IllegalArgumentException.class,
                () -> probe.inspect("/outside/dir"));
        assertThat(zhProbeErr.getMessage()).contains("独立书库目录");
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        IllegalArgumentException enProbeErr = assertThrows(IllegalArgumentException.class,
                () -> probe.inspect("/outside/dir"));
        assertThat(enProbeErr.getMessage()).contains("independent library directory");

        Path bookFile = rootDir.resolve("book.epub");
        Files.writeString(bookFile, "actual-bytes");
        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        when(roots.findById(ROOT_ID)).thenReturn(Optional.of(new LibraryRoot(
                ROOT_ID, "main", rootDir.toString(), rootDir.toString(),
                LibraryRoot.RootStatus.ONLINE, true, true, true, true, 10_000L, OffsetDateTime.now(), null)));
        FileLeaseRepository leases = mock(FileLeaseRepository.class);
        when(leases.acquireRead(eq(FILE_ID), any(), any())).thenReturn(new FileLeaseRepository.Lease(FILE_ID, "h"));
        KnowledgeTextGateway gateway = new KnowledgeTextGateway(
                roots, leases, new PathPolicy(), new FileFingerprints(), new com.elexvx.humite.filemanagement.infrastructure.BookTextSampler());

        ApiException changed = assertThrows(ApiException.class, () -> gateway.verify(new BookFile(
                FILE_ID, BOOK_ID, ROOT_ID, "book.epub", BookFormat.EPUB, BookFileStatus.AVAILABLE,
                12L, OffsetDateTime.now(), "sha256:stale", false, false, false)));
        assertEquals("KNOWLEDGE_SOURCE_CHANGED", changed.code());
        assertEquals("Book file has changed. Please rescan first.",
                messages.get(Locale.ENGLISH, changed.messageKey(), changed.messageArgs()));
    }
}
