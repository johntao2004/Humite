package com.elexvx.humite.annotations;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.articles.ArticleService;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.catalog.BookReviewRepository;
import com.elexvx.humite.catalog.BookReviewService;
import com.elexvx.humite.catalog.ReviewVisibility;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.filemanagement.infrastructure.PrivateContentStore;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import com.elexvx.humite.vault.VaultKeyCipher;
import com.elexvx.humite.vault.VaultKeyService;
import com.elexvx.humite.vault.VaultService;
import java.io.ByteArrayInputStream;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class AnnotationsAndVaultI18nTest {
    private static final UUID USER_ID = UUID.fromString("00000000-0000-0000-0000-000000000201");
    private static final UUID BOOK_ID = UUID.fromString("00000000-0000-0000-0000-000000000202");
    private static final Principal USER_PRINCIPAL = () -> "reader";

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void annotationControllerRepositoryAndReadingPostsLocalizeInChineseAndEnglish() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        UserRepository users = mock(UserRepository.class);
        HumiteUser reader = new HumiteUser(USER_ID, "reader", "Reader", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(users.findByUsername("reader")).thenReturn(Optional.of(reader));

        AnnotationRepository annotations = mock(AnnotationRepository.class);
        when(annotations.list(USER_ID, BOOK_ID)).thenReturn(List.of());
        BookRepository books = mock(BookRepository.class);

        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AnnotationController(
                        annotations, mock(AnnotationApplicationService.class), users, books, new AnnotationExportService()))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        mvc.perform(get("/api/v1/annotations/books/" + BOOK_ID + "/export/DOCX")
                        .principal(USER_PRINCIPAL)
                        .header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ANNOTATIONS_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("这本书还没有可导出的笔记或划线。"));

        mvc.perform(get("/api/v1/annotations/books/" + BOOK_ID + "/export/DOCX")
                        .principal(USER_PRINCIPAL)
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ANNOTATIONS_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("This book has no notes or highlights to export yet."));

        AnnotationRepository realRepo = new AnnotationRepository(mock(DSLContext.class));
        ApiException invalidCursor = assertThrows(ApiException.class,
                () -> realRepo.listBooks(USER_ID, null, "bad-cursor", 10));
        assertEquals("INVALID_CURSOR", invalidCursor.code());
        assertEquals("Invalid pagination cursor.",
                messages.get(Locale.ENGLISH, invalidCursor.messageKey(), invalidCursor.messageArgs()));

        BookReviewService bookReviewService = mock(BookReviewService.class);
        UUID reviewId = UUID.randomUUID();
        when(bookReviewService.mine(any(), any(), any(), anyInt())).thenReturn(List.of(
                new BookReviewRepository.BookReview(reviewId, BOOK_ID, USER_ID, "Reader", "Post Title", "Markdown",
                        ReviewVisibility.PRIVATE, 1L, OffsetDateTime.now(), OffsetDateTime.now())));
        when(books.references(List.of(BOOK_ID))).thenReturn(Map.of());
        ArticleService articleService = mock(ArticleService.class);
        when(articleService.references(List.of(), USER_PRINCIPAL)).thenReturn(Map.of());

        ReadingPostsService postsService = new ReadingPostsService(
                mock(ArticlePostRepository.class), bookReviewService, books, articleService, users);

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        assertEquals("原文不可用",
                postsService.mine(ReadingPostsService.Kind.BOOK, (String) null, USER_PRINCIPAL).items().getFirst().sourceTitle());

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        assertEquals("Source unavailable",
                postsService.mine(ReadingPostsService.Kind.BOOK, (String) null, USER_PRINCIPAL).items().getFirst().sourceTitle());

        ApiException unsupportedFilter = assertThrows(ApiException.class,
                () -> postsService.mine(ReadingPostsService.Kind.ARTICLE, BOOK_ID, null, USER_PRINCIPAL));
        assertEquals("UNSUPPORTED_POST_FILTER", unsupportedFilter.code());
        assertEquals("Filtering posts is currently supported by book only.",
                messages.get(Locale.ENGLISH, unsupportedFilter.messageKey(), unsupportedFilter.messageArgs()));
    }

    @Test
    void vaultCipherKeyAndServiceExceptionsLocalizeInChineseAndEnglish() {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        VaultKeyCipher unconfiguredCipher = new VaultKeyCipher("");
        ApiException noKey = assertThrows(ApiException.class,
                () -> unconfiguredCipher.encrypt(USER_ID, "{}", new byte[32]));
        assertEquals("VAULT_KEY_UNAVAILABLE", noKey.code());
        assertEquals("服务器加密密钥不可用，请联系站点所有者检查配置。",
                messages.get(Locale.SIMPLIFIED_CHINESE, noKey.messageKey(), noKey.messageArgs()));
        assertEquals("Server encryption key is unavailable. Please ask the site owner to check configuration.",
                messages.get(Locale.ENGLISH, noKey.messageKey(), noKey.messageArgs()));

        VaultKeyCipher validCipher = new VaultKeyCipher("test-vault-master-key");
        ApiException badDecrypt = assertThrows(ApiException.class,
                () -> validCipher.decrypt(USER_ID, "{}", "not-valid-ciphertext"));
        assertEquals("VAULT_KEY_UNAVAILABLE", badDecrypt.code());
        assertEquals("Unable to read encrypted content key. Please ask the site owner to check the server key; existing books were not modified.",
                messages.get(Locale.ENGLISH, badDecrypt.messageKey(), badDecrypt.messageArgs()));

        UserRepository users = mock(UserRepository.class);
        HumiteUser reader = new HumiteUser(USER_ID, "reader", "Reader", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(users.findByUsername("reader")).thenReturn(Optional.of(reader));

        VaultKeyService keyService = new VaultKeyService(mock(DSLContext.class), users, validCipher);
        ApiException authRequired = assertThrows(ApiException.class, () -> keyService.open(null));
        assertEquals("AUTH_REQUIRED", authRequired.code());
        assertEquals("Please sign in first.",
                messages.get(Locale.ENGLISH, authRequired.messageKey(), authRequired.messageArgs()));

        ApiException badKey = assertThrows(ApiException.class,
                () -> keyService.migrate("short", 1L, USER_PRINCIPAL));
        assertEquals("VAULT_KEY_INVALID", badKey.code());
        assertEquals("Invalid content key format.",
                messages.get(Locale.ENGLISH, badKey.messageKey(), badKey.messageArgs()));

        VaultService vaultService = new VaultService(mock(DSLContext.class), users, mock(PrivateContentStore.class));
        ApiException badEnvelope = assertThrows(ApiException.class,
                () -> vaultService.updateConfig("{bad-json", 0L, USER_PRINCIPAL));
        assertEquals("ENVELOPE_INVALID", badEnvelope.code());
        assertEquals("Invalid key envelope format.",
                messages.get(Locale.ENGLISH, badEnvelope.messageKey(), badEnvelope.messageArgs()));

        ApiException badInput = assertThrows(ApiException.class,
                () -> vaultService.createObject(UUID.randomUUID(), "manifest", "state", 0, USER_PRINCIPAL));
        assertEquals("VAULT_INPUT", badInput.code());
        assertEquals("Invalid ciphertext format or size.",
                messages.get(Locale.ENGLISH, badInput.messageKey(), badInput.messageArgs()));

        ApiException badState = assertThrows(ApiException.class,
                () -> vaultService.updateState(UUID.randomUUID(), null, USER_PRINCIPAL));
        assertEquals("STATE_SIZE", badState.code());
        assertEquals("Encrypted state record is too large.",
                messages.get(Locale.ENGLISH, badState.messageKey(), badState.messageArgs()));

        ApiException vaultAuth = assertThrows(ApiException.class,
                () -> vaultService.uploadChunk(UUID.randomUUID(), 0, new ByteArrayInputStream(new byte[32]), null));
        assertEquals("AUTH_REQUIRED", vaultAuth.code());
        assertEquals("Please sign in first.",
                messages.get(Locale.ENGLISH, vaultAuth.messageKey(), vaultAuth.messageArgs()));
    }
}
