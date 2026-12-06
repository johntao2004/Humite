package com.elexvx.humite.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookMetadataRepository.BookMetadata;
import com.elexvx.humite.catalog.BookMetadataRepository.MetadataPatch;
import com.elexvx.humite.catalog.BookStatusService.BookUserState;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.filemanagement.FileFingerprints;
import com.elexvx.humite.filemanagement.FileLeaseRepository;
import com.elexvx.humite.filemanagement.FileOperationModels.ExecuteRequest;
import com.elexvx.humite.filemanagement.FileOperationModels.FileConflict;
import com.elexvx.humite.filemanagement.FileOperationModels.Operation;
import com.elexvx.humite.filemanagement.FileOperationModels.Preview;
import com.elexvx.humite.filemanagement.FileOperationModels.PreviewRequest;
import com.elexvx.humite.filemanagement.FileOperationRepository;
import com.elexvx.humite.filemanagement.FileOperationRepository.ExecutionRecord;
import com.elexvx.humite.filemanagement.FileOperationRepository.PreviewRecord;
import com.elexvx.humite.filemanagement.FileOperationService;
import com.elexvx.humite.filemanagement.FileOperationStatus;
import com.elexvx.humite.filemanagement.FileOperationType;
import com.elexvx.humite.filemanagement.FileTransactionExecutor;
import com.elexvx.humite.filemanagement.FileVersionRepository;
import com.elexvx.humite.filemanagement.PathPolicy;
import com.elexvx.humite.filemanagement.RecycleBinRepository;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRoot.RootStatus;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(MetadataControllerAutoFileOpsTest.Config.class)
@ActiveProfiles("api")
class MetadataControllerAutoFileOpsTest {
    private static final UUID BOOK_ID = UUID.fromString("6b07e2aa-1d15-4d47-a329-2678a7d91d20");
    private static final UUID FILE_ID = UUID.fromString("7c07e2aa-1d15-4d47-a329-2678a7d91d21");

    @Configuration
    @EnableWebMvc
    @EnableWebSecurity
    @EnableMethodSecurity
    @Import({MetadataController.class, ApiExceptionHandler.class})
    static class Config {
        @Bean
        SecurityFilterChain testSecurityFilterChain(HttpSecurity http) throws Exception {
            return http.authorizeHttpRequests(requests -> requests.anyRequest().authenticated())
                    .exceptionHandling(errors -> errors.authenticationEntryPoint(
                            (request, response, exception) -> response.setStatus(401)))
                    .build();
        }

        @Bean BookMetadataRepository metadata() { return mock(BookMetadataRepository.class); }
        @Bean BookRepository books() { return mock(BookRepository.class); }
        @Bean FileOperationService fileOperations() { return mock(FileOperationService.class); }
        @Bean BookCoverService covers() { return mock(BookCoverService.class); }
        @Bean KnowledgeTextGateway source() { return mock(KnowledgeTextGateway.class); }
        @Bean MetadataEditingService editing() { return mock(MetadataEditingService.class); }
        @Bean PathPolicy pathPolicy() { return new PathPolicy(); }
        @Bean BookStatusService bookStatus() { return mock(BookStatusService.class); }
    }

    @Autowired WebApplicationContext context;
    @Autowired BookMetadataRepository metadata;
    @Autowired BookRepository books;
    @Autowired FileOperationService fileOperations;
    @Autowired MetadataEditingService editing;
    @Autowired BookStatusService bookStatus;

    private MockMvc mvc;
    private BookFile availableFile;

    @BeforeEach
    void setUp() {
        reset(metadata, books, fileOperations, editing, bookStatus);
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        availableFile = new BookFile(FILE_ID, BOOK_ID, UUID.randomUUID(), "Author/Old Title.pdf",
                BookFormat.PDF, BookFileStatus.AVAILABLE, 1024L, OffsetDateTime.now(),
                "sha256:abc", false, false, false);
        when(metadata.find(BOOK_ID)).thenReturn(Optional.of(new BookMetadata(
                BOOK_ID, "Old Title", null, List.of("Author"), List.of(), "zh-CN", "Publisher",
                "2025-01", "9787111111111",
                List.of(new BookIdentifier("ISBN", "9787111111111")), 4, "简介", "丛书",
                BigDecimal.ONE, List.of("标签"), List.of("FBA"), null, "/cover", Map.of(), false,
                null, null, null, null, List.of("条目1"))));
        when(bookStatus.findUserState(any(java.security.Principal.class), eq(BOOK_ID)))
                .thenReturn(new BookUserState(true, false));
        when(books.findActiveFiles(BOOK_ID)).thenReturn(List.of(availableFile));
        when(books.findPreferredFile(BOOK_ID)).thenReturn(Optional.of(availableFile));
    }

    @Test
    void getMetadataAttachesUserReadAndArchivedStatesAndIdentifiersAndRating() throws Exception {
        mvc.perform(get("/api/v1/books/{id}/metadata", BOOK_ID).with(user("reader").roles("MEMBER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.isRead").value(true))
                .andExpect(jsonPath("$.archived").value(false))
                .andExpect(jsonPath("$.rating").value(4))
                .andExpect(jsonPath("$.identifiers[0].type").value("ISBN"))
                .andExpect(jsonPath("$.identifiers[0].value").value("9787111111111"));
    }

    @Test
    void patchReturns409WithConflictsOnTitleRenameCollisionBeforeMutatingDb() throws Exception {
        UUID token = UUID.randomUUID();
        when(fileOperations.previewTitleRename(eq(availableFile), eq("New Title"), any()))
                .thenReturn(new Preview(token, FileOperationType.RENAME, "root/Author/Old Title.pdf",
                        "root/Author/New Title.pdf", 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(new FileConflict("TARGET_EXISTS", "Target already exists", "root/Author/New Title.pdf")),
                        List.of()));

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "title": "New Title",
                                  "manualFields": ["title"],
                                  "writeBack": false
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("FILE_OPERATION_CONFLICT"))
                .andExpect(jsonPath("$.conflicts[0].code").value("TARGET_EXISTS"));

        verify(editing, never()).update(any(), any(), any(), any(), any(), any());
        verify(editing, never()).update(any(), any(), any(), any(), any(), any(), anyBoolean());
    }

    @Test
    void patchReturns409WithConflictsOnWritebackProtectedBeforeMutatingDb() throws Exception {
        UUID token = UUID.randomUUID();
        when(fileOperations.preview(any(PreviewRequest.class), any()))
                .thenReturn(new Preview(token, FileOperationType.WRITE_METADATA, "root/Author/Old Title.pdf",
                        null, 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(new FileConflict("WRITEBACK_PROTECTED", "Protected file", "root/Author/Old Title.pdf")),
                        List.of()));

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "rating": 5,
                                  "manualFields": ["rating"],
                                  "writeBack": true
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("FILE_OPERATION_CONFLICT"))
                .andExpect(jsonPath("$.conflicts[0].code").value("WRITEBACK_PROTECTED"));

        verify(editing, never()).update(any(), any(), any(), any(), any(), any());
        verify(fileOperations, never()).executeWriteMetadataSync(any(), anyString(), any());
    }

    @Test
    void patchWithConfirmFileConflictsPersistsDbAndSkipsConflictingWriteback() throws Exception {
        UUID wbToken = UUID.randomUUID();
        when(fileOperations.previewTitleRename(eq(availableFile), eq("New Title"), any()))
                .thenReturn(new Preview(UUID.randomUUID(), FileOperationType.RENAME, "root/Author/Old Title.pdf",
                        "root/Author/New Title.pdf", 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(new FileConflict("TARGET_EXISTS", "Target already exists", "root/Author/New Title.pdf")),
                        List.of()));
        when(fileOperations.preview(any(PreviewRequest.class), any()))
                .thenReturn(new Preview(wbToken, FileOperationType.WRITE_METADATA, "root/Author/Old Title.pdf",
                        null, 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(new FileConflict("WRITEBACK_PROTECTED", "Protected", "root/Author/Old Title.pdf")),
                        List.of()));

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "title": "New Title",
                                  "identifiers": [
                                    {"type": "ISBN", "value": "9787302123456"},
                                    {"type": "DOI", "value": "10.1000/182"}
                                  ],
                                  "rating": 0,
                                  "manualFields": ["title", "identifiers", "rating"],
                                  "writeBack": true,
                                  "confirmFileConflicts": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.writeBackPreview.conflicts[0].code").value("WRITEBACK_PROTECTED"))
                .andExpect(jsonPath("$.writeBackOperation").doesNotExist());

        ArgumentCaptor<MetadataPatch> patchCaptor = ArgumentCaptor.forClass(MetadataPatch.class);
        verify(editing).update(eq(BOOK_ID), patchCaptor.capture(), eq((Boolean) null), any(), any(), any(), eq(true));
        MetadataPatch captured = patchCaptor.getValue();
        assertThat(captured.identifiers()).containsExactly(
                new BookIdentifier("ISBN", "9787302123456"),
                new BookIdentifier("DOI", "10.1000/182"));
        assertThat(captured.isbn()).isEqualTo("9787302123456");
        assertThat(captured.rating()).isNull();
        verify(fileOperations, never()).executeWriteMetadataSync(any(), anyString(), any());
    }

    @Test
    void patchExecutesWriteMetadataSyncWhenNoConflictsExist() throws Exception {
        UUID wbToken = UUID.randomUUID();
        UUID opId = UUID.randomUUID();
        when(fileOperations.previewTitleRename(eq(availableFile), eq("Clean Title"), any()))
                .thenReturn(new Preview(UUID.randomUUID(), FileOperationType.RENAME, "root/Author/Old Title.pdf",
                        "root/Author/Clean Title.pdf", 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(), List.of()));
        when(fileOperations.preview(any(PreviewRequest.class), any()))
                .thenReturn(new Preview(wbToken, FileOperationType.WRITE_METADATA, "root/Author/Clean Title.pdf",
                        null, 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(), List.of()));
        when(fileOperations.executeWriteMetadataSync(eq(new ExecuteRequest(wbToken, "sha256:abc")), anyString(), any()))
                .thenReturn(new Operation(opId, FileOperationType.WRITE_METADATA, FileOperationStatus.SUCCEEDED,
                        "root/Author/Clean Title.pdf", null, OffsetDateTime.now(), "COMPLETE", null, null));

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "title": "Clean Title",
                                  "rating": 5,
                                  "manualFields": ["title", "rating"],
                                  "writeBack": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.writeBackOperation.id").value(opId.toString()))
                .andExpect(jsonPath("$.writeBackOperation.status").value("SUCCEEDED"));

        verify(editing).update(eq(BOOK_ID), any(), eq((Boolean) null), any(), any(), any());
        verify(fileOperations).executeWriteMetadataSync(eq(new ExecuteRequest(wbToken, "sha256:abc")), anyString(), any());
    }

    @Test
    void patchPrechecksRenameConflictForMismatchedLegacyFilenameEvenWithoutTitleChange() throws Exception {
        BookFile legacyFile = new BookFile(FILE_ID, BOOK_ID, availableFile.libraryRootId(),
                "Author/Legacy Name.pdf", BookFormat.PDF, BookFileStatus.AVAILABLE, 1024L,
                OffsetDateTime.now(), "sha256:abc", false, false, false);
        when(books.findActiveFiles(BOOK_ID)).thenReturn(List.of(legacyFile));
        when(books.findPreferredFile(BOOK_ID)).thenReturn(Optional.of(legacyFile));
        when(fileOperations.previewTitleRename(eq(legacyFile), eq("Old Title"), any()))
                .thenReturn(new Preview(UUID.randomUUID(), FileOperationType.RENAME, "root/Author/Legacy Name.pdf",
                        "root/Author/Old Title.pdf", 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(new FileConflict("TARGET_EXISTS", "Target already exists", "root/Author/Old Title.pdf")),
                        List.of()));

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "rating": 5,
                                  "manualFields": ["rating"],
                                  "writeBack": false
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("FILE_OPERATION_CONFLICT"))
                .andExpect(jsonPath("$.conflicts[0].code").value("TARGET_EXISTS"));

        verify(editing, never()).update(any(), any(), any(), any(), any(), any());
        verify(editing, never()).update(any(), any(), any(), any(), any(), any(), anyBoolean());

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "rating": 5,
                                  "manualFields": ["rating"],
                                  "writeBack": false,
                                  "confirmFileConflicts": true
                                }
                                """))
                .andExpect(status().isOk());

        ArgumentCaptor<MetadataPatch> patchCaptor = ArgumentCaptor.forClass(MetadataPatch.class);
        verify(editing).update(eq(BOOK_ID), patchCaptor.capture(), eq((Boolean) null), any(), any(), any(), eq(true));
        assertThat(patchCaptor.getValue().rating()).isEqualTo(5);
    }

    @Test
    void executeWriteMetadataSyncClaimsAndRunsExecutorImmediately(@TempDir Path rootDir) throws Exception {
        Path sourceFile = rootDir.resolve("Author/Book.pdf");
        Files.createDirectories(sourceFile.getParent());
        Files.writeString(sourceFile, "pdf-bytes");
        FileFingerprints fingerprints = new FileFingerprints();
        String fp = fingerprints.sha256(sourceFile);

        UUID actorId = UUID.randomUUID();
        UUID rootId = UUID.randomUUID();
        UUID token = UUID.randomUUID();
        UUID opId = UUID.randomUUID();
        Principal actor = () -> "owner";

        BookRepository bookRepo = mock(BookRepository.class);
        LibraryRootRepository rootRepo = mock(LibraryRootRepository.class);
        UserRepository userRepo = mock(UserRepository.class);
        FileOperationRepository opRepo = mock(FileOperationRepository.class);
        FileTransactionExecutor executor = mock(FileTransactionExecutor.class);

        when(userRepo.findByUsername("owner")).thenReturn(Optional.of(new HumiteUser(
                actorId, "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null)));
        when(bookRepo.findFile(FILE_ID)).thenReturn(Optional.of(new BookFile(
                FILE_ID, BOOK_ID, rootId, "Author/Book.pdf", BookFormat.PDF, BookFileStatus.AVAILABLE,
                Files.size(sourceFile), OffsetDateTime.now(), fp, false, false, false)));
        when(rootRepo.findById(rootId)).thenReturn(Optional.of(new LibraryRoot(
                rootId, "主书库", rootDir.toString(), rootDir.toRealPath().toString(),
                RootStatus.ONLINE, true, true, true, true, null, OffsetDateTime.now(), null)));

        var preview = new PreviewRecord(token, actorId, FileOperationType.WRITE_METADATA, FILE_ID, null, null,
                rootId, rootId, "主书库/Author/Book.pdf", null, fp, 0, "[]", "[]", OffsetDateTime.now().plusMinutes(5));
        var planned = new Operation(opId, FileOperationType.WRITE_METADATA, FileOperationStatus.PLANNED,
                preview.sourcePath(), null, OffsetDateTime.now(), "VALIDATING", null, null);
        var succeeded = new Operation(opId, FileOperationType.WRITE_METADATA, FileOperationStatus.SUCCEEDED,
                preview.sourcePath(), null, OffsetDateTime.now(), "COMPLETE", null, null);
        var execution = new ExecutionRecord(opId, actorId, FileOperationType.WRITE_METADATA, FILE_ID, null, null,
                rootId, rootId, preview.sourcePath(), null, fp);

        when(opRepo.findPreview(token)).thenReturn(Optional.of(preview));
        when(opRepo.create(actorId, "wb-sync-key", preview)).thenReturn(planned);
        when(opRepo.claim(opId)).thenReturn(Optional.of(execution));
        when(opRepo.find(opId)).thenReturn(Optional.of(succeeded));

        var service = new FileOperationService(bookRepo, rootRepo, userRepo, opRepo, new PathPolicy(),
                fingerprints, mock(FileLeaseRepository.class), mock(RecycleBinRepository.class),
                mock(FileVersionRepository.class), mock(RolePermissionService.class), executor);

        Operation result = service.executeWriteMetadataSync(new ExecuteRequest(token, fp), "wb-sync-key", actor);
        assertThat(result.status()).isEqualTo(FileOperationStatus.SUCCEEDED);
        verify(opRepo).claim(opId);
        verify(executor).execute(execution);

        UUID trashToken = UUID.randomUUID();
        var trashPreview = new PreviewRecord(trashToken, actorId, FileOperationType.TRASH, FILE_ID, null, null,
                rootId, rootId, "主书库/Author/Book.pdf", null, fp, 0, "[]", "[]", OffsetDateTime.now().plusMinutes(5));
        var trashOp = new Operation(UUID.randomUUID(), FileOperationType.TRASH, FileOperationStatus.PLANNED,
                trashPreview.sourcePath(), null, OffsetDateTime.now(), "VALIDATING", null, null);
        when(opRepo.findPreview(trashToken)).thenReturn(Optional.of(trashPreview));
        when(opRepo.create(actorId, "wb-trash-key", trashPreview)).thenReturn(trashOp);
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                        service.executeWriteMetadataSync(new ExecuteRequest(trashToken, fp), "wb-trash-key", actor))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("INVALID_OPERATION_TYPE"));
    }

    @Test
    void patchRejectsInvalidRatingBoundsPartialIdentifiersAndExcessiveIdentifierCount() throws Exception {
        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("{\"rating\":6,\"manualFields\":[\"rating\"],\"writeBack\":false}"))
                .andExpect(status().isBadRequest());

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("{\"rating\":-1,\"manualFields\":[\"rating\"],\"writeBack\":false}"))
                .andExpect(status().isBadRequest());

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("{\"identifiers\":[{\"type\":\"ISBN\",\"value\":\"   \"}],\"manualFields\":[\"identifiers\"],\"writeBack\":false}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_BOOK_IDENTIFIER"));

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("{\"identifiers\":[{\"type\":\"\",\"value\":\"9787302123456\"}],\"manualFields\":[\"identifiers\"],\"writeBack\":false}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_BOOK_IDENTIFIER"));

        StringBuilder tooMany = new StringBuilder("{\"identifiers\":[");
        for (int i = 0; i < 31; i++) {
            if (i > 0) tooMany.append(',');
            tooMany.append("{\"type\":\"ID\",\"value\":\"").append(i).append("\"}");
        }
        tooMany.append("],\"manualFields\":[\"identifiers\"],\"writeBack\":false}");
        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content(tooMany.toString()))
                .andExpect(status().isBadRequest());
    }

    @Test
    void patchDeduplicatesStripsIdentifiersAndDropsBlankRows() throws Exception {
        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "identifiers": [
                                    {"type": "  ISBN ", "value": " 9787302123456 "},
                                    {"type": "ISBN", "value": "9787302123456"},
                                    {"type": "  ", "value": " "}
                                  ],
                                  "manualFields": ["identifiers"],
                                  "writeBack": false
                                }
                                """))
                .andExpect(status().isOk());

        ArgumentCaptor<MetadataPatch> patchCaptor = ArgumentCaptor.forClass(MetadataPatch.class);
        verify(editing).update(eq(BOOK_ID), patchCaptor.capture(), eq((Boolean) null), any(), any(), any());
        assertThat(patchCaptor.getValue().identifiers())
                .containsExactly(new BookIdentifier("ISBN", "9787302123456"));
        assertThat(patchCaptor.getValue().isbn()).isEqualTo("9787302123456");
    }

    @Test
    void patchChecksAllActiveFilesForMultiFileConflictsAndExecutesNonConflictingWritebackOnConfirm() throws Exception {
        UUID epubId = UUID.fromString("8d07e2aa-1d15-4d47-a329-2678a7d91d22");
        BookFile epubFile = new BookFile(epubId, BOOK_ID, UUID.randomUUID(), "Author/Old Title.epub",
                BookFormat.EPUB, BookFileStatus.AVAILABLE, 2048L, OffsetDateTime.now(),
                "sha256:epub", false, false, false);
        when(books.findActiveFiles(BOOK_ID)).thenReturn(List.of(epubFile, availableFile));
        when(books.findPreferredFile(BOOK_ID)).thenReturn(Optional.of(availableFile));

        when(fileOperations.previewTitleRename(eq(epubFile), eq("New Title"), any()))
                .thenReturn(new Preview(UUID.randomUUID(), FileOperationType.RENAME, "root/Author/Old Title.epub",
                        "root/Author/New Title.epub", 0, "sha256:epub", OffsetDateTime.now().plusMinutes(5),
                        List.of(new FileConflict("TARGET_EXISTS", "EPUB target exists", "root/Author/New Title.epub")),
                        List.of()));
        when(fileOperations.previewTitleRename(eq(availableFile), eq("New Title"), any()))
                .thenReturn(new Preview(UUID.randomUUID(), FileOperationType.RENAME, "root/Author/Old Title.pdf",
                        "root/Author/New Title.pdf", 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(), List.of()));

        UUID wbToken = UUID.randomUUID();
        UUID opId = UUID.randomUUID();
        when(fileOperations.preview(any(PreviewRequest.class), any()))
                .thenReturn(new Preview(wbToken, FileOperationType.WRITE_METADATA, "root/Author/New Title.pdf",
                        null, 0, "sha256:abc", OffsetDateTime.now().plusMinutes(5),
                        List.of(), List.of()));
        when(fileOperations.executeWriteMetadataSync(eq(new ExecuteRequest(wbToken, "sha256:abc")), anyString(), any()))
                .thenReturn(new Operation(opId, FileOperationType.WRITE_METADATA, FileOperationStatus.SUCCEEDED,
                        "root/Author/New Title.pdf", null, OffsetDateTime.now(), "COMPLETE", null, null));

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "title": "New Title",
                                  "manualFields": ["title"],
                                  "writeBack": true,
                                  "confirmFileConflicts": false
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("FILE_OPERATION_CONFLICT"))
                .andExpect(jsonPath("$.conflicts[0].code").value("TARGET_EXISTS"))
                .andExpect(jsonPath("$.conflicts[0].path").value("root/Author/New Title.epub"));

        verify(editing, never()).update(any(), any(), any(), any(), any(), any());

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "title": "New Title",
                                  "manualFields": ["title"],
                                  "writeBack": true,
                                  "confirmFileConflicts": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.writeBackOperation.id").value(opId.toString()))
                .andExpect(jsonPath("$.writeBackOperation.status").value("SUCCEEDED"));

        verify(editing).update(eq(BOOK_ID), any(), eq((Boolean) null), any(), any(), any(), eq(true));
        verify(fileOperations).executeWriteMetadataSync(eq(new ExecuteRequest(wbToken, "sha256:abc")), anyString(), any());
    }

    @Test
    void patchReturns409InsteadOf500WhenWritebackFileUnavailable() throws Exception {
        when(books.findPreferredFile(BOOK_ID)).thenReturn(Optional.empty());

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "rating": 5,
                                  "manualFields": ["rating"],
                                  "writeBack": true
                                }
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("FILE_OPERATION_CONFLICT"))
                .andExpect(jsonPath("$.conflicts[0].code").value("BOOK_FILE_UNAVAILABLE"));

        verify(editing, never()).update(any(), any(), any(), any(), any(), any());

        mvc.perform(patch("/api/v1/books/{id}/metadata", BOOK_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("""
                                {
                                  "rating": 5,
                                  "manualFields": ["rating"],
                                  "writeBack": true,
                                  "confirmFileConflicts": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.writeBackOperation").doesNotExist());

        verify(editing).update(eq(BOOK_ID), any(), eq((Boolean) null), any(), any(), any(), eq(true));
    }
}
