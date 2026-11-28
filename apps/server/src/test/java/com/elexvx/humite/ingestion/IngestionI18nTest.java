package com.elexvx.humite.ingestion;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.config.UploadAsyncConfig;
import com.elexvx.humite.filemanagement.ContentStorageService;
import java.io.IOException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class IngestionI18nTest {
    @TempDir
    Path tempDir;

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void extractedBookExtractorAndUploadAsyncDecoratorLocalizeBilingually() throws Exception {
        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        ExtractedBook zhBook = new ExtractedBook("  ", null, List.of(), List.of(), null, null, null, null, null,
                null, null, List.of(), null, null, null);
        assertEquals("未命名藏书", zhBook.title());
        assertEquals(List.of("未知作者"), zhBook.authors());

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        ExtractedBook enBook = new ExtractedBook("about:blank", null, List.of(), List.of(), null, null, null, null, null,
                null, null, List.of(), null, null, null);
        assertEquals("Untitled Book", enBook.title());
        assertEquals(List.of("Unknown Author"), enBook.authors());

        Path badEpub = tempDir.resolve("missing-container.epub");
        try (ZipOutputStream zip = new ZipOutputStream(Files.newOutputStream(badEpub))) {
            zip.putNextEntry(new ZipEntry("mimetype"));
            zip.write("application/epub+zip".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        IOException epubErr = assertThrows(IOException.class,
                () -> new BookMetadataExtractor().extract(badEpub, BookFormat.EPUB, tempDir, "sha256:k"));
        assertEquals("EPUB is missing container.xml", epubErr.getMessage());

        Method execMethod = UploadAsyncConfig.class.getDeclaredMethod("bookUploadExecutor");
        execMethod.setAccessible(true);
        Executor executor = (Executor) execMethod.invoke(new UploadAsyncConfig());
        AtomicReference<Locale> workerLocale = new AtomicReference<>();
        CompletableFuture<Void> future = new CompletableFuture<>();
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        executor.execute(() -> {
            workerLocale.set(HumiteMessages.defaultInstance().currentLocale());
            future.complete(null);
        });
        future.get(5, TimeUnit.SECONDS);
        assertEquals(Locale.ENGLISH, workerLocale.get());
    }

    @Test
    void libraryRootControllerAndRegistrationLocalizeBilingually() throws Exception {
        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        ContentStorageService contentStorage = mock(ContentStorageService.class);
        when(contentStorage.scanAll()).thenReturn(false);
        LibraryRootController rootController = new LibraryRootController(
                roots, new LibraryRootRegistrationService(), mock(LibraryRootCapabilityService.class), contentStorage);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(rootController)
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        mvc.perform(post("/api/v1/library-roots/preview")
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"path\":\"/library\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("LIBRARY_ROOT_REGISTRATION_DISABLED"))
                .andExpect(jsonPath("$.detail").value("当前仅使用默认书库，暂不支持新增书库。"));

        mvc.perform(post("/api/v1/library-roots/preview")
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"path\":\"/library\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("LIBRARY_ROOT_REGISTRATION_DISABLED"))
                .andExpect(jsonPath("$.detail").value("Only the default library root is currently used; adding new library roots is not supported."));

        mvc.perform(post("/api/v1/library-roots/check")
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("CONTENT_SCAN_FAILED"))
                .andExpect(jsonPath("$.detail").value("Article or encrypted vault directory scan did not complete. Check directory readability and try again."));
    }
}
