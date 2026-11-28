package com.elexvx.humite.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.knowledge.KnowledgeDraft;
import com.elexvx.humite.catalog.knowledge.KnowledgeDraftService;
import com.elexvx.humite.catalog.knowledge.KnowledgeRepository;
import com.elexvx.humite.catalog.knowledge.KnowledgeService;
import com.elexvx.humite.catalog.terms.MetadataTerm;
import com.elexvx.humite.catalog.terms.MetadataTermKind;
import com.elexvx.humite.catalog.terms.MetadataTermRepository;
import com.elexvx.humite.catalog.terms.MetadataTermService;
import com.elexvx.humite.catalog.terms.MetadataTermText;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.filemanagement.FileFingerprints;
import com.elexvx.humite.filemanagement.infrastructure.BookTextSampler;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.jooq.tools.jdbc.MockConnection;
import org.jooq.tools.jdbc.MockDataProvider;
import org.jooq.tools.jdbc.MockResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class CatalogI18nTest {
    private static final UUID BOOK_ID = UUID.fromString("00000000-0000-0000-0000-000000000101");
    private static final UUID ROOT_ID = UUID.fromString("00000000-0000-0000-0000-000000000102");
    private static final UUID USER_ID = UUID.fromString("00000000-0000-0000-0000-000000000103");
    private static final Principal OWNER_PRINCIPAL = () -> "owner";

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void metadataTermTextResolvesCanonicalLabelsInBothLocalesAndPreservesCustomLabels() {
        assertEquals(new MetadataTermText.LanguageValue("zh", "中文"),
                MetadataTermText.language("zh", "Chinese", Locale.SIMPLIFIED_CHINESE));
        assertEquals(new MetadataTermText.LanguageValue("zh", "Chinese"),
                MetadataTermText.language("zh", "中文", Locale.ENGLISH));
        assertEquals(new MetadataTermText.LanguageValue("en", "英文"),
                MetadataTermText.language("en", "English", Locale.SIMPLIFIED_CHINESE));
        assertEquals(new MetadataTermText.LanguageValue("en", "English"),
                MetadataTermText.language("en", "英文", Locale.ENGLISH));
        assertEquals(new MetadataTermText.LanguageValue("und", "未指定语言"),
                MetadataTermText.language("und", "Custom Und", Locale.SIMPLIFIED_CHINESE));
        assertEquals(new MetadataTermText.LanguageValue("und", "Unspecified language"),
                MetadataTermText.language("und", "未指定语言", Locale.ENGLISH));
        assertEquals(new MetadataTermText.LanguageValue("no", "挪威语"),
                MetadataTermText.language("nor", "Norwegian", Locale.SIMPLIFIED_CHINESE));
        assertEquals(new MetadataTermText.LanguageValue("no", "Norwegian"),
                MetadataTermText.language("nor", "挪威语", Locale.ENGLISH));

        assertEquals(new MetadataTermText.LanguageValue("zh", "简体中文（注音版）"),
                MetadataTermText.language("zh", "简体中文（注音版）", Locale.ENGLISH));
        assertEquals(new MetadataTermText.LanguageValue("no", "Old Norse Custom"),
                MetadataTermText.language("no", "Old Norse Custom", Locale.SIMPLIFIED_CHINESE));

        assertEquals("Chinese", MetadataTermText.displayLanguageLabel("zh", "中文", Locale.ENGLISH));
        assertEquals("中文", MetadataTermText.displayLanguageLabel("zh", "Chinese", Locale.SIMPLIFIED_CHINESE));
        assertEquals("Unspecified language", MetadataTermText.displayLanguageLabel("und", null, Locale.ENGLISH));
        assertEquals("未指定语言", MetadataTermText.displayLanguageLabel("und", "anything", Locale.SIMPLIFIED_CHINESE));
        assertEquals("Norwegian", MetadataTermText.displayLanguageLabel("no", "挪威语", Locale.ENGLISH));
        assertEquals("方言注释版", MetadataTermText.displayLanguageLabel("zh", "方言注释版", Locale.ENGLISH));

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        IllegalArgumentException zhInvalid = assertThrows(IllegalArgumentException.class,
                () -> MetadataTermText.clean("<script>", MetadataTermKind.TAG));
        assertThat(zhInvalid.getMessage()).contains("词条内容无效或超过 200 字符");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        IllegalArgumentException enInvalid = assertThrows(IllegalArgumentException.class,
                () -> MetadataTermText.clean("<script>", MetadataTermKind.TAG));
        assertThat(enInvalid.getMessage()).contains("Metadata term is invalid or exceeds 200 characters");
    }

    @Test
    void bookRepositoryFormatsWordCountInChineseAndEnglish() {
        assertNull(BookRepository.formatWordCount(null, Locale.SIMPLIFIED_CHINESE));
        assertNull(BookRepository.formatWordCount(null, Locale.ENGLISH));

        assertEquals("1 字", BookRepository.formatWordCount(1L, Locale.SIMPLIFIED_CHINESE));
        assertEquals("1 word", BookRepository.formatWordCount(1L, Locale.ENGLISH));

        assertEquals("500 字", BookRepository.formatWordCount(500L, Locale.SIMPLIFIED_CHINESE));
        assertEquals("500 words", BookRepository.formatWordCount(500L, Locale.ENGLISH));

        assertEquals("9999 字", BookRepository.formatWordCount(9_999L, Locale.SIMPLIFIED_CHINESE));
        assertEquals("9999 words", BookRepository.formatWordCount(9_999L, Locale.ENGLISH));

        assertEquals("1.0 万字", BookRepository.formatWordCount(10_000L, Locale.SIMPLIFIED_CHINESE));
        assertEquals("10.0k words", BookRepository.formatWordCount(10_000L, Locale.ENGLISH));

        assertEquals("1.2 万字", BookRepository.formatWordCount(12_345L, Locale.SIMPLIFIED_CHINESE));
        assertEquals("12.3k words", BookRepository.formatWordCount(12_345L, Locale.ENGLISH));
    }

    @Test
    void bookControllerAndBooklistEnsurePublicLocalizeErrorsThroughHttpPipeline() throws Exception {
        BookRepository books = mock(BookRepository.class);
        when(books.findSummary(any(), any())).thenReturn(Optional.empty());
        when(books.findCover(BOOK_ID)).thenReturn(Optional.empty());
        UserRepository users = mock(UserRepository.class);
        HumiteUser owner = new HumiteUser(USER_ID, "owner", "Owner", "hash", UserRole.OWNER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(users.findByUsername("owner")).thenReturn(Optional.of(owner));

        MockMvc mvc = MockMvcBuilders.standaloneSetup(new BookController(books, users))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        mvc.perform(get("/api/v1/books/" + BOOK_ID)
                        .principal(OWNER_PRINCIPAL)
                        .header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("未找到这本书。"));

        mvc.perform(get("/api/v1/books/" + BOOK_ID)
                        .principal(OWNER_PRINCIPAL)
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("Book not found."));

        mvc.perform(get("/api/v1/books/" + BOOK_ID + "/cover")
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("COVER_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("Cover has not been generated yet."));

        BooklistRepository booklists = mock(BooklistRepository.class);
        UUID listId = UUID.randomUUID();
        when(booklists.findRaw(listId)).thenReturn(new BooklistRepository.RawBooklist(
                listId, USER_ID, "Owner", BooklistKind.PERSONAL, BooklistVisibility.PRIVATE,
                "Reading List", null, 1L, OffsetDateTime.now()));
        when(booklists.nonPublicBookTitles(listId))
                .thenReturn(List.of("Book1", "Book2", "Book3", "Book4", "Book5", "Book6"));
        BooklistService booklistService = new BooklistService(booklists, books, users);

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        ApiException tooManyZh = assertThrows(ApiException.class, () -> booklistService.update(
                listId, "Updated", null, BooklistVisibility.PUBLIC, 1L, OWNER_PRINCIPAL));
        assertEquals("BOOKLIST_PUBLIC_BOOKS_REQUIRED", tooManyZh.code());
        HumiteMessages messages = HumiteMessages.defaultInstance();
        assertEquals("公开书单只能包含公共书目，请先处理：Book1、Book2、Book3、Book4、Book5 等 6 本。",
                messages.get(Locale.SIMPLIFIED_CHINESE, tooManyZh.messageKey(), tooManyZh.messageArgs()));

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        ApiException tooManyEn = assertThrows(ApiException.class, () -> booklistService.update(
                listId, "Updated", null, BooklistVisibility.PUBLIC, 1L, OWNER_PRINCIPAL));
        assertEquals("BOOKLIST_PUBLIC_BOOKS_REQUIRED", tooManyEn.code());
        assertEquals("Public booklists can only include public books. Please handle these first: Book1, Book2, Book3, Book4, Book5 (6 total).",
                messages.get(Locale.ENGLISH, tooManyEn.messageKey(), tooManyEn.messageArgs()));
        LocaleContextHolder.resetLocaleContext();

        ApiException blankTitle = assertThrows(ApiException.class, () -> booklistService.create(
                BooklistKind.PERSONAL, BooklistVisibility.PRIVATE, "   ", null, OWNER_PRINCIPAL));
        assertEquals("BOOKLIST_TITLE_REQUIRED", blankTitle.code());
        assertEquals("Please enter a booklist title.",
                messages.get(Locale.ENGLISH, blankTitle.messageKey(), blankTitle.messageArgs()));
    }

    @Test
    void coverCategoryReviewDisplayThemaKnowledgeAndMetadataTermErrorsLocalizeInBothLocales() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        UserRepository users = mock(UserRepository.class);
        HumiteUser owner = new HumiteUser(USER_ID, "owner", "Owner", "hash", UserRole.OWNER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        HumiteUser member = new HumiteUser(UUID.randomUUID(), "member", "Member", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(users.findByUsername("owner")).thenReturn(Optional.of(owner));
        when(users.findByUsername("member")).thenReturn(Optional.of(member));

        BookRepository books = mock(BookRepository.class);
        BookFile availableFile = new BookFile(UUID.randomUUID(), BOOK_ID, ROOT_ID, "book.epub", BookFormat.EPUB,
                BookFileStatus.AVAILABLE, 128L, OffsetDateTime.now(), "sha256:abc", false, false, false);
        when(books.findPreferredFile(BOOK_ID)).thenReturn(Optional.of(availableFile));
        when(books.exists(BOOK_ID)).thenReturn(true);

        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        when(roots.findById(ROOT_ID)).thenReturn(Optional.of(new LibraryRoot(
                ROOT_ID, "main", "/tmp/missing", "/tmp/missing",
                LibraryRoot.RootStatus.ONLINE, true, false, false, false, 1000L, OffsetDateTime.now(), null)));
        BookCoverService coverService = new BookCoverService(
                books, mock(BookCoverRepository.class), roots, users,
                mock(FileFingerprints.class), new HumiteProperties(null, null, null, null, null, null, null, null, null, null, null),
                mock(AuditService.class));

        ApiException readOnly = assertThrows(ApiException.class,
                () -> coverService.upload(BOOK_ID, new byte[]{1, 2, 3}, OWNER_PRINCIPAL));
        assertEquals("ROOT_READ_ONLY", readOnly.code());
        assertEquals("书库当前不可写。", messages.get(Locale.SIMPLIFIED_CHINESE, readOnly.messageKey(), readOnly.messageArgs()));
        assertEquals("Library root is currently read-only.", messages.get(Locale.ENGLISH, readOnly.messageKey(), readOnly.messageArgs()));

        when(roots.findById(ROOT_ID)).thenReturn(Optional.of(new LibraryRoot(
                ROOT_ID, "main", "/tmp/missing", "/tmp/missing",
                LibraryRoot.RootStatus.ONLINE, true, true, true, true, 1000L, OffsetDateTime.now(), null)));
        ApiException invalidCover = assertThrows(ApiException.class,
                () -> coverService.upload(BOOK_ID, "not-an-image".getBytes(), OWNER_PRINCIPAL));
        assertEquals("INVALID_COVER", invalidCover.code());
        assertEquals("封面格式不支持或像素过大",
                messages.get(Locale.SIMPLIFIED_CHINESE, invalidCover.messageKey(), invalidCover.messageArgs()));
        assertEquals("Unsupported cover format or image dimensions too large.",
                messages.get(Locale.ENGLISH, invalidCover.messageKey(), invalidCover.messageArgs()));

        CategoryService categoryService = new CategoryService(mock(CategoryRepository.class), books, users);
        ApiException catForbidden = assertThrows(ApiException.class,
                () -> categoryService.create("Sci-Fi", null, () -> "member"));
        assertEquals("CATEGORY_MANAGEMENT_FORBIDDEN", catForbidden.code());
        assertEquals("Only the site owner or an administrator can manage categories.",
                messages.get(Locale.ENGLISH, catForbidden.messageKey(), catForbidden.messageArgs()));

        BookReviewService reviewService = new BookReviewService(mock(BookReviewRepository.class), books, users);
        ApiException invalidTitle = assertThrows(ApiException.class,
                () -> reviewService.create(BOOK_ID, "   ", "body", ReviewVisibility.PRIVATE, OWNER_PRINCIPAL));
        assertEquals("REVIEW_TITLE_INVALID", invalidTitle.code());
        assertEquals("Title is required and cannot exceed 200 characters.",
                messages.get(Locale.ENGLISH, invalidTitle.messageKey(), invalidTitle.messageArgs()));

        DisplayCatalogService displayService = new DisplayCatalogService(
                mock(DisplayCatalogRepository.class), books, users, mock(AuditService.class));
        ApiException missingBook = assertThrows(ApiException.class,
                () -> displayService.add(UUID.randomUUID(), 0L, OWNER_PRINCIPAL));
        assertEquals("BOOK_NOT_FOUND", missingBook.code());
        assertEquals("Only existing library books can be added to the public catalog.",
                messages.get(Locale.ENGLISH, missingBook.messageKey(), missingBook.messageArgs()));

        ApiException invalidThema = assertThrows(ApiException.class,
                () -> ThemaSubjects.validate(List.of("INVALID")));
        assertEquals("INVALID_THEMA_SUBJECT", invalidThema.code());
        assertEquals("Please choose up to 4 valid Thema subject codes; root categories are for browsing only.",
                messages.get(Locale.ENGLISH, invalidThema.messageKey(), invalidThema.messageArgs()));

        KnowledgeDraftService draftService = new KnowledgeDraftService(
                books, mock(KnowledgeRepository.class), mock(KnowledgeTextGateway.class),
                mock(com.elexvx.humite.ai.AiMetadataService.class), mock(RolePermissionService.class));
        ApiException staleDraft = assertThrows(ApiException.class, () -> draftService.saveBook(
                BOOK_ID, new KnowledgeDraft(List.of(), "sha256:stale", 0, 0, null), OWNER_PRINCIPAL));
        assertEquals("KNOWLEDGE_SOURCE_CHANGED", staleDraft.code());
        assertEquals("The book text has changed. Please re-analyze knowledge points before saving.",
                messages.get(Locale.ENGLISH, staleDraft.messageKey(), staleDraft.messageArgs()));

        var ai = mock(com.elexvx.humite.ai.AiMetadataService.class);
        when(ai.hasAvailableProvider(null)).thenReturn(false);
        KnowledgeService knowledgeService = new KnowledgeService(
                books, mock(KnowledgeRepository.class), mock(KnowledgeTextGateway.class), ai);
        ApiException aiUnavailable = assertThrows(ApiException.class, () -> knowledgeService.generate(BOOK_ID));
        assertEquals("AI_UNAVAILABLE", aiUnavailable.code());
        assertEquals("Please enable an available AI provider in settings before extracting knowledge points.",
                messages.get(Locale.ENGLISH, aiUnavailable.messageKey(), aiUnavailable.messageArgs()));

        MetadataTermRepository termRepository = mock(MetadataTermRepository.class);
        when(termRepository.search(any(), anyString(), anyInt())).thenReturn(List.of());
        RolePermissionService permissions = mock(RolePermissionService.class);
        when(permissions.actor(OWNER_PRINCIPAL)).thenReturn(owner);
        when(permissions.snapshot(OWNER_PRINCIPAL)).thenReturn(
                new RolePermissionService.Snapshot(UserRole.OWNER, 1L, Set.of("library.edit")));
        MetadataTermService termService = new MetadataTermService(termRepository, permissions);

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        assertEquals("中文", termService.previewLanguage("zh", "Chinese").label());
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        assertEquals("Chinese", termService.previewLanguage("zh", "中文").label());
        ApiException invalidKind = assertThrows(ApiException.class,
                () -> termService.create(null, new MetadataTermService.TermInput("a", "b"), OWNER_PRINCIPAL));
        assertEquals("INVALID_METADATA_TERM_KIND", invalidKind.code());
        assertEquals("Invalid metadata term kind.",
                messages.get(Locale.ENGLISH, invalidKind.messageKey(), invalidKind.messageArgs()));

        MockDataProvider provider = ctx -> {
            var dslFactory = DSL.using(SQLDialect.POSTGRES);
            var idField = DSL.field("id", UUID.class);
            var valueField = DSL.field("value", String.class);
            var labelField = DSL.field("label", String.class);
            var result = dslFactory.newResult(idField, valueField, labelField);
            result.add(dslFactory.newRecord(idField, valueField, labelField)
                    .values(UUID.randomUUID(), "zh", "中文"));
            result.add(dslFactory.newRecord(idField, valueField, labelField)
                    .values(UUID.randomUUID(), "custom-dialect", "方言注释版"));
            return new MockResult[]{new MockResult(2, result)};
        };
        DSLContext mockDsl = DSL.using(new MockConnection(provider), SQLDialect.POSTGRES);
        MetadataTermRepository realTermRepo = new MetadataTermRepository(mockDsl);
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        List<MetadataTerm> enResults = realTermRepo.search(MetadataTermKind.LANGUAGE, "zh", 10);
        assertThat(enResults).extracting(MetadataTerm::label).containsExactly("Chinese", "方言注释版");
    }

    @Test
    void languageTermSearchMatchesCrossLocaleLabelsAndEnsureFailureLocalizesUnderEn() {
        assertThat(MetadataTermText.matchingLanguageValues("Chinese")).contains("zh");
        assertThat(MetadataTermText.matchingLanguageValues("中文")).contains("zh");
        assertThat(MetadataTermText.matchingLanguageValues("Chi")).contains("zh");

        AtomicReference<String> capturedSql = new AtomicReference<>();
        AtomicReference<Object[]> capturedBindings = new AtomicReference<>();
        MockDataProvider crossProvider = ctx -> {
            capturedSql.set(ctx.sql());
            capturedBindings.set(ctx.bindings());
            var dslFactory = DSL.using(SQLDialect.POSTGRES);
            var idField = DSL.field("id", UUID.class);
            var valueField = DSL.field("value", String.class);
            var labelField = DSL.field("label", String.class);
            var result = dslFactory.newResult(idField, valueField, labelField);
            if (ctx.sql().contains("lower(value) in")) {
                List<Object> bindings = Arrays.asList(ctx.bindings());
                if (bindings.contains("zh")) {
                    result.add(dslFactory.newRecord(idField, valueField, labelField)
                            .values(UUID.randomUUID(), "zh", "中文"));
                }
            }
            return new MockResult[]{new MockResult(result.size(), result)};
        };
        MetadataTermRepository termRepo = new MetadataTermRepository(
                DSL.using(new MockConnection(crossProvider), SQLDialect.POSTGRES));

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        List<MetadataTerm> enHits = termRepo.search(MetadataTermKind.LANGUAGE, "Chinese", 10);
        assertThat(capturedSql.get()).contains("lower(value) in");
        assertThat(Arrays.asList(capturedBindings.get())).contains("zh");
        assertThat(enHits).hasSize(1);
        assertThat(enHits.getFirst().value()).isEqualTo("zh");
        assertThat(enHits.getFirst().label()).isEqualTo("Chinese");

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        List<MetadataTerm> zhHits = termRepo.search(MetadataTermKind.LANGUAGE, "中文", 10);
        assertThat(capturedSql.get()).contains("lower(value) in");
        assertThat(Arrays.asList(capturedBindings.get())).contains("zh");
        assertThat(zhHits).hasSize(1);
        assertThat(zhHits.getFirst().value()).isEqualTo("zh");
        assertThat(zhHits.getFirst().label()).isEqualTo("中文");

        MockDataProvider emptyProvider = ctx -> new MockResult[]{new MockResult(0,
                DSL.using(SQLDialect.POSTGRES).newResult(
                        DSL.field("id", UUID.class), DSL.field("value", String.class), DSL.field("label", String.class)))};
        MetadataTermRepository failingRepo = new MetadataTermRepository(
                DSL.using(new MockConnection(emptyProvider), SQLDialect.POSTGRES));
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        IllegalStateException ensureFailure = assertThrows(IllegalStateException.class,
                () -> failingRepo.ensure(MetadataTermKind.TAG, "Fantasy", "Fantasy"));
        assertEquals("Unable to save metadata term.", ensureFailure.getMessage());

        MetadataEditingService editingService = new MetadataEditingService(
                mock(BookMetadataRepository.class), mock(DisplayCatalogService.class),
                mock(com.elexvx.humite.filemanagement.BookTitleFileService.class));
        IllegalStateException missingTermsSvc = assertThrows(IllegalStateException.class,
                () -> editingService.update(BOOK_ID,
                        new BookMetadataRepository.MetadataPatch("Title", null, List.of("Author"), List.of(),
                                null, null, null, null, null, null, null, List.of(), List.of(), new String[0], null, null),
                        null, null, List.of("term1"), OWNER_PRINCIPAL));
        assertEquals("Metadata vocabulary service is not configured", missingTermsSvc.getMessage());

        IllegalStateException missingDraftSvc = assertThrows(IllegalStateException.class,
                () -> editingService.update(BOOK_ID,
                        new BookMetadataRepository.MetadataPatch("Title", null, List.of("Author"), List.of(),
                                null, null, null, null, null, null, null, List.of(), List.of(), new String[0], null, null),
                        null, new KnowledgeDraft(List.of(), "sha256:1", 0, 0, null), null, OWNER_PRINCIPAL));
        assertEquals("Knowledge draft service is not configured", missingDraftSvc.getMessage());

        MockDataProvider badJsonProvider = ctx -> {
            var dslFactory = DSL.using(SQLDialect.POSTGRES);
            var bookIdF = DSL.field("book_id", UUID.class);
            var statusF = DSL.field("status", String.class);
            var providerF = DSL.field("provider_id", String.class);
            var sampledF = DSL.field("sampled_sections", Integer.class);
            var totalF = DSL.field("total_sections", Integer.class);
            var genAtF = DSL.field("generated_at", OffsetDateTime.class);
            var startedAtF = DSL.field("started_at", OffsetDateTime.class);
            var pointsTextF = DSL.field("points_text", String.class);
            var res = dslFactory.newResult(bookIdF, statusF, providerF, sampledF, totalF, genAtF, startedAtF, pointsTextF);
            res.add(dslFactory.newRecord(bookIdF, statusF, providerF, sampledF, totalF, genAtF, startedAtF, pointsTextF)
                    .values(BOOK_ID, "READY", "openai", 1, 1, OffsetDateTime.now(), OffsetDateTime.now(), "{invalid-json"));
            return new MockResult[]{new MockResult(1, res)};
        };
        KnowledgeRepository badKnowledgeRepo = new KnowledgeRepository(
                DSL.using(new MockConnection(badJsonProvider), SQLDialect.POSTGRES),
                new tools.jackson.databind.json.JsonMapper());
        IllegalStateException badKnowledgeEx = assertThrows(IllegalStateException.class, badKnowledgeRepo::list);
        assertEquals("Stored knowledge data format is invalid.", badKnowledgeEx.getMessage());
    }
}
