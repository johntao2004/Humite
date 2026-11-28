package com.elexvx.humite.reading;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.annotations.AnnotationRepository;
import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.catalog.BookFileStatus;
import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.catalog.DisplayCatalogRepository;
import com.elexvx.humite.catalog.DisplayCatalogService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.filemanagement.FileLeaseRepository;
import com.elexvx.humite.filemanagement.PathPolicy;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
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
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ReadingI18nTest {
    private static final UUID BOOK_ID = UUID.fromString("00000000-0000-0000-0000-000000000301");
    private static final UUID FILE_ID = UUID.fromString("00000000-0000-0000-0000-000000000302");
    private static final UUID ROOT_ID = UUID.fromString("00000000-0000-0000-0000-000000000303");
    private static final UUID USER_ID = UUID.fromString("00000000-0000-0000-0000-000000000304");
    private static final Principal USER_PRINCIPAL = () -> "reader";

    @TempDir
    Path tempDir;

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void bookContentResponseLocalizesErrorsAndPreservesContentRangeHeader() {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        MockHttpServletResponse response = new MockHttpServletResponse();

        ApiException empty = assertThrows(ApiException.class,
                () -> BookContentResponse.select(response, null, 0));
        assertEquals("BOOK_FILE_NOT_FOUND", empty.code());
        assertEquals("书籍文件为空。", messages.get(Locale.SIMPLIFIED_CHINESE, empty.messageKey(), empty.messageArgs()));
        assertEquals("Book file is empty.", messages.get(Locale.ENGLISH, empty.messageKey(), empty.messageArgs()));

        ApiException multiRange = assertThrows(ApiException.class,
                () -> BookContentResponse.select(response, "bytes=0-1,2-3", 10));
        assertEquals(416, multiRange.status().value());
        assertEquals("INVALID_RANGE", multiRange.code());
        assertEquals("bytes */10", response.getHeader(HttpHeaders.CONTENT_RANGE));
        assertEquals("仅支持单段 HTTP Range。",
                messages.get(Locale.SIMPLIFIED_CHINESE, multiRange.messageKey(), multiRange.messageArgs()));
        assertEquals("Only single-range HTTP Range requests are supported.",
                messages.get(Locale.ENGLISH, multiRange.messageKey(), multiRange.messageArgs()));

        ApiException badRange = assertThrows(ApiException.class,
                () -> BookContentResponse.select(response, "bytes=10-", 10));
        assertEquals(416, badRange.status().value());
        assertEquals("INVALID_RANGE", badRange.code());
        assertEquals("bytes */10", response.getHeader(HttpHeaders.CONTENT_RANGE));
        assertEquals("请求的字节范围无效。",
                messages.get(Locale.SIMPLIFIED_CHINESE, badRange.messageKey(), badRange.messageArgs()));
        assertEquals("Requested byte range is invalid.",
                messages.get(Locale.ENGLISH, badRange.messageKey(), badRange.messageArgs()));
    }

    @Test
    void bookExcerptServiceLocalizesErrorsInChineseAndEnglish() {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        BookRepository books = mock(BookRepository.class);
        DisplayCatalogService display = mock(DisplayCatalogService.class);
        AnnotationRepository annotations = mock(AnnotationRepository.class);
        when(annotations.list(USER_ID, BOOK_ID)).thenReturn(List.of());
        when(books.findPreferredFile(BOOK_ID)).thenReturn(Optional.empty());

        BookExcerptService service = new BookExcerptService(books, display, annotations, mock(KnowledgeTextGateway.class));

        ApiException userMissing = assertThrows(ApiException.class, () -> service.extractForUser(BOOK_ID, USER_ID));
        assertEquals("BOOK_NOT_FOUND", userMissing.code());
        assertEquals("未找到这本书。",
                messages.get(Locale.SIMPLIFIED_CHINESE, userMissing.messageKey(), userMissing.messageArgs()));
        assertEquals("Book not found.",
                messages.get(Locale.ENGLISH, userMissing.messageKey(), userMissing.messageArgs()));

        var unavailablePublic = mock(DisplayCatalogRepository.DisplayBook.class);
        when(unavailablePublic.available()).thenReturn(false);
        when(display.findPublic(BOOK_ID)).thenReturn(unavailablePublic);
        ApiException publicUnavailable = assertThrows(ApiException.class, () -> service.extractForPublic(BOOK_ID));
        assertEquals("BOOK_FILE_NOT_FOUND", publicUnavailable.code());
        assertEquals("书籍文件暂不可用。",
                messages.get(Locale.SIMPLIFIED_CHINESE, publicUnavailable.messageKey(), publicUnavailable.messageArgs()));
        assertEquals("Book file is temporarily unavailable.",
                messages.get(Locale.ENGLISH, publicUnavailable.messageKey(), publicUnavailable.messageArgs()));

        var availablePublic = mock(DisplayCatalogRepository.DisplayBook.class);
        when(availablePublic.available()).thenReturn(true);
        when(display.findPublic(BOOK_ID)).thenReturn(availablePublic);
        ApiException publicFileMissing = assertThrows(ApiException.class, () -> service.extractForPublic(BOOK_ID));
        assertEquals("BOOK_FILE_NOT_FOUND", publicFileMissing.code());
        assertEquals("书籍文件不存在。",
                messages.get(Locale.SIMPLIFIED_CHINESE, publicFileMissing.messageKey(), publicFileMissing.messageArgs()));
        assertEquals("Book file not found.",
                messages.get(Locale.ENGLISH, publicFileMissing.messageKey(), publicFileMissing.messageArgs()));
    }

    @Test
    void readingAndPublicReadingControllersReturnLocalizedProblemDetailsAndContentRange() throws Exception {
        BookRepository books = mock(BookRepository.class);
        DisplayCatalogService display = mock(DisplayCatalogService.class);
        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        UserRepository users = mock(UserRepository.class);
        HumiteUser reader = new HumiteUser(USER_ID, "reader", "Reader", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(users.findByUsername("reader")).thenReturn(Optional.of(reader));
        FileLeaseRepository leases = mock(FileLeaseRepository.class);
        PathPolicy pathPolicy = new PathPolicy();

        ReadingController readingController = new ReadingController(
                books, roots, users, mock(ReadingRepository.class), leases, pathPolicy);
        PublicReadingController publicController = new PublicReadingController(
                display, books, roots, leases, pathPolicy);

        MockMvc mvc = MockMvcBuilders.standaloneSetup(readingController, publicController)
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        when(books.findPreferredFile(BOOK_ID)).thenReturn(Optional.empty());

        mvc.perform(put("/api/v1/books/" + BOOK_ID + "/position")
                        .principal(USER_PRINCIPAL)
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locator\":\"cfi:1\",\"progress\":0.5,\"deviceId\":\"web\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("未找到这本书。"));

        mvc.perform(put("/api/v1/books/" + BOOK_ID + "/position")
                        .principal(USER_PRINCIPAL)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"locator\":\"cfi:1\",\"progress\":0.5,\"deviceId\":\"web\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("Book not found."));

        mvc.perform(post("/api/v1/books/" + BOOK_ID + "/reading-time")
                        .principal(USER_PRINCIPAL)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"seconds\":10}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("Book not found."));

        mvc.perform(get("/api/v1/books/" + BOOK_ID + "/content")
                        .principal(USER_PRINCIPAL)
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_FILE_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("Book file not found."));

        var unavailablePublic = mock(DisplayCatalogRepository.DisplayBook.class);
        when(unavailablePublic.available()).thenReturn(false);
        when(display.findPublic(BOOK_ID)).thenReturn(unavailablePublic);

        mvc.perform(get("/api/v1/display-books/" + BOOK_ID + "/content")
                        .header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_FILE_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("书籍文件暂不可用。"));

        mvc.perform(get("/api/v1/display-books/" + BOOK_ID + "/content")
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_FILE_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("Book file is temporarily unavailable."));

        var availablePublic = mock(DisplayCatalogRepository.DisplayBook.class);
        when(availablePublic.available()).thenReturn(true);
        when(display.findPublic(BOOK_ID)).thenReturn(availablePublic);

        mvc.perform(get("/api/v1/display-books/" + BOOK_ID + "/content")
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("BOOK_FILE_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("Book file not found."));

        Path bookPath = tempDir.resolve("sample.epub");
        Files.write(bookPath, new byte[]{1, 2, 3, 4});
        BookFile file = new BookFile(FILE_ID, BOOK_ID, ROOT_ID, "sample.epub", BookFormat.EPUB,
                BookFileStatus.AVAILABLE, 4L, OffsetDateTime.now(), "sha256:fp", false, false, false);
        when(books.findPreferredFile(BOOK_ID)).thenReturn(Optional.of(file));
        when(roots.findById(ROOT_ID)).thenReturn(Optional.of(new LibraryRoot(
                ROOT_ID, "main", tempDir.toString(), tempDir.toRealPath().toString(),
                LibraryRoot.RootStatus.ONLINE, true, true, true, true, 1000L, OffsetDateTime.now(), null)));
        when(leases.acquireRead(org.mockito.ArgumentMatchers.eq(FILE_ID), org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.any()))
                .thenReturn(new FileLeaseRepository.Lease(FILE_ID, "holder"));

        mvc.perform(get("/api/v1/display-books/" + BOOK_ID + "/content")
                        .header(HttpHeaders.RANGE, "bytes=99-")
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isRequestedRangeNotSatisfiable())
                .andExpect(header().string(HttpHeaders.CONTENT_RANGE, "bytes */4"))
                .andExpect(jsonPath("$.code").value("INVALID_RANGE"))
                .andExpect(jsonPath("$.detail").value("Requested byte range is invalid."));
    }
}
