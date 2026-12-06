package com.elexvx.humite.ingestion.upload;

import static com.elexvx.humite.ingestion.upload.BookUploadModels.BookUploadStatus;
import static com.elexvx.humite.ingestion.upload.BookUploadModels.MetadataCandidate;
import static com.elexvx.humite.ingestion.upload.BookUploadModels.MetadataDraft;
import static com.elexvx.humite.ingestion.upload.BookUploadModels.MetadataSource;
import static com.elexvx.humite.ingestion.upload.BookUploadModels.UploadEntity;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.elexvx.humite.ai.AiMetadataService;
import com.elexvx.humite.ai.AiSettingsService;
import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.catalog.DisplayCatalogService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.config.UploadAsyncConfig;
import com.elexvx.humite.filemanagement.FileFingerprints;
import com.elexvx.humite.filemanagement.FileInspector;
import com.elexvx.humite.filemanagement.PathPolicy;
import com.elexvx.humite.ingestion.BookMetadataExtractor;
import com.elexvx.humite.ingestion.CatalogIngestionRepository;
import com.elexvx.humite.ingestion.ExtractedBook;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import jakarta.servlet.http.HttpServletRequest;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.SSLSession;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.core.task.TaskDecorator;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class UploadI18nTest {
    private static final UUID OWNER_ID = UUID.fromString("00000000-0000-0000-0000-000000000701");
    private static final UUID MEMBER_ID = UUID.fromString("00000000-0000-0000-0000-000000000702");
    private static final UUID ROOT_ID = UUID.fromString("00000000-0000-0000-0000-000000000703");
    private static final Principal OWNER = () -> "owner";
    private static final Principal MEMBER = () -> "member";

    @TempDir
    Path tempDir;

    @AfterEach
    void resetLocale() {
        HumiteLocaleFilter.restoreLocale(null);
        RequestContextHolder.resetRequestAttributes();
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void metadataProviderSettingsLocalizesDescriptionsAndErrors() {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        HumiteProperties props = new HumiteProperties(null, null, null, null, null, null, null, null, null,
                new HumiteProperties.MetadataProviders(true), null);
        MetadataProviderSettingsRepository repo = mock(MetadataProviderSettingsRepository.class);
        when(repo.findEnabled()).thenReturn(Map.of());
        RolePermissionService permissions = mock(RolePermissionService.class);
        HumiteUser owner = new HumiteUser(OWNER_ID, "owner", "Owner", "hash", UserRole.OWNER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        HumiteUser member = new HumiteUser(MEMBER_ID, "member", "Member", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(permissions.actor(OWNER)).thenReturn(owner);
        when(permissions.actor(MEMBER)).thenReturn(member);
        org.mockito.Mockito.doThrow(ApiException.localizedForbidden("PERMISSION_DENIED", "error.security.permission_denied"))
                .when(permissions).require(org.mockito.ArgumentMatchers.eq(MEMBER), org.mockito.ArgumentMatchers.anyString());

        MetadataProviderSettingsService service = new MetadataProviderSettingsService(
                props, repo, permissions, mock(AuditService.class));

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        var zhView = service.view(OWNER);
        assertThat(zhView.providers()).extracting(MetadataProviderSettingsService.MetadataProviderView::description)
                .containsExactly("公开书目服务，无需部署密钥。",
                        "官方书目数据，可补充版本、作者、出版社、ISBN 与语言信息。");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        var enView = service.view(OWNER);
        assertThat(enView.providers()).extracting(MetadataProviderSettingsService.MetadataProviderView::description)
                .containsExactly("Public bibliographic service; no deployment key required.",
                        "Open bibliographic data to supplement edition, author, publisher, ISBN, and language details.");

        ApiException invalid = assertThrows(ApiException.class, () -> service.update(List.of(), OWNER));
        assertEquals("METADATA_PROVIDER_SETTINGS_INVALID", invalid.code());
        assertEquals("Select at least one valid metadata source.",
                messages.get(Locale.ENGLISH, invalid.messageKey(), invalid.messageArgs()));

        ApiException unknown = assertThrows(ApiException.class,
                () -> service.update(List.of(new MetadataProviderSettingsService.ProviderSettingInput("BAD", true)), OWNER));
        assertEquals("METADATA_PROVIDER_UNKNOWN", unknown.code());
        assertEquals("Invalid metadata source identifier.",
                messages.get(Locale.ENGLISH, unknown.messageKey(), unknown.messageArgs()));

        ApiException dup = assertThrows(ApiException.class, () -> service.update(List.of(
                new MetadataProviderSettingsService.ProviderSettingInput("WIKIDATA", true),
                new MetadataProviderSettingsService.ProviderSettingInput("WIKIDATA", false)), OWNER));
        assertEquals("METADATA_PROVIDER_DUPLICATE", dup.code());
        assertEquals("Metadata sources must be unique and include an enabled status.",
                messages.get(Locale.ENGLISH, dup.messageKey(), dup.messageArgs()));

        ApiException denied = assertThrows(ApiException.class, () -> service.view(MEMBER));
        assertEquals("PERMISSION_DENIED", denied.code());
        assertEquals("Your current role does not have permission for this feature.",
                messages.get(Locale.ENGLISH, denied.messageKey(), denied.messageArgs()));
    }

    @Test
    void wikidataProviderAndEnrichmentLocalizeLabelsCacheKeysErrorsAndFilterUnknownAuthors() throws Exception {
        ObjectMapper json = new JsonMapper();
        BookUploadRepository uploads = mock(BookUploadRepository.class);
        when(uploads.cached(anyString(), anyString())).thenReturn(null);

        String isbn = "9780306406157";
        String entitiesJson = """
                {"entities":{
                  "Q123":{"id":"Q123","labels":{"zh":{"value":"测试中文书名"},"en":{"value":"English Book Title"}},"claims":{
                    "P31":[{"mainsnak":{"snaktype":"value","datavalue":{"value":{"id":"Q3331189"}}},"rank":"normal"}],
                    "P212":[{"mainsnak":{"snaktype":"value","datavalue":{"value":"9780306406157"}},"rank":"normal"}]
                  }}
                }}
                """;
        HttpClient http = mock(HttpClient.class);
        when(http.send(any(HttpRequest.class), org.mockito.ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> {
                    HttpRequest req = inv.getArgument(0);
                    String body = req.uri().getHost().equals("query.wikidata.org")
                            ? "{\"results\":{\"bindings\":[{\"item\":{\"value\":\"http://www.wikidata.org/entity/Q123\"}}]}}"
                            : entitiesJson;
                    return testResponse(req, 200, body);
                });

        WikidataMetadataProvider provider = new WikidataMetadataProvider(uploads, json, http);
        MetadataDraft draft = new MetadataDraft("Title", null, List.of("Unknown Author"), List.of(), "en", null, null,
                isbn, null, null, null, List.of(), null, null, Map.of(), "Unknown Author/Title.epub");

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        List<MetadataCandidate> zhCandidates = provider.search(draft, false);
        assertThat(zhCandidates).hasSize(1);
        assertEquals("测试中文书名", zhCandidates.getFirst().title());
        assertEquals("ISBN 精确匹配", zhCandidates.getFirst().matchReason());

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        List<MetadataCandidate> enCandidates = provider.search(draft, false);
        assertThat(enCandidates).hasSize(1);
        assertEquals("English Book Title", enCandidates.getFirst().title());
        assertEquals("ISBN exact match", enCandidates.getFirst().matchReason());

        ArgumentCaptor<String> cacheHashes = ArgumentCaptor.forClass(String.class);
        verify(uploads, times(2)).cache(eq("WIKIDATA"), cacheHashes.capture(), anyString(), any());
        assertThat(cacheHashes.getAllValues().get(0)).isNotEqualTo(cacheHashes.getAllValues().get(1));

        HttpClient timeoutHttp = mock(HttpClient.class);
        when(timeoutHttp.send(any(HttpRequest.class), org.mockito.ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenThrow(new HttpTimeoutException("timed out"));
        WikidataMetadataProvider timeoutProvider = new WikidataMetadataProvider(uploads, json, timeoutHttp);
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        var timeoutResult = timeoutProvider.searchWithErrors(draft, true);
        assertThat(timeoutResult.errorDetail())
                .isEqualTo("Wikidata query timed out. Please check your network and try again later.");

        HumiteProperties props = new HumiteProperties(null, null, null, null, null, null, null, null, null,
                new HumiteProperties.MetadataProviders(false), null);
        MetadataProviderSettingsService settings = mock(MetadataProviderSettingsService.class);
        when(settings.isEnabled(MetadataSource.OPEN_LIBRARY)).thenReturn(false);
        when(settings.isEnabled(MetadataSource.WIKIDATA)).thenReturn(true);
        AiMetadataService ai = mock(AiMetadataService.class);
        when(ai.match(any(), any(), any(), eq(false)))
                .thenReturn(new AiMetadataService.MatchResult(List.of(), List.of(), List.of("AI disabled")));

        MetadataEnrichmentService enrichment = new MetadataEnrichmentService(
                uploads, props, ai, json, settings, timeoutProvider);
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        MetadataEnrichmentService.MatchResult matchResult = enrichment.match(draft, null, false);
        assertThat(matchResult.errorDetail())
                .contains("Wikidata: Wikidata query timed out", "; AI disabled");

        IllegalArgumentException coverErr = assertThrows(IllegalArgumentException.class,
                () -> enrichment.downloadCover(null, 100));
        assertEquals("Candidate does not have a downloadable authoritative cover", coverErr.getMessage());

        MetadataEnrichmentService.EnrichmentResult filled = enrichment.enrich(draft);
        assertThat(filled.draft().authors()).containsExactly("Unknown Author");
    }

    @Test
    void uploadProcessorPrecheckAndUploadServiceLocalizeBilingually() throws Exception {
        BookUploadRepository uploads = mock(BookUploadRepository.class);
        UUID uploadId = UUID.randomUUID();
        when(uploads.find(uploadId)).thenReturn(Optional.of(new UploadEntity(
                uploadId, OWNER_ID, ROOT_ID, "main", "book.epub", ".humite-staging/uploads/" + uploadId + "/book.part",
                BookFormat.EPUB, 100L, 100L, "sha256:fp", BookUploadStatus.INSPECTING, false, false, false,
                null, null, List.of(), null, null, null, null, List.of(), null, null, null, null, null,
                OffsetDateTime.now().plusHours(1), OffsetDateTime.now(), OffsetDateTime.now())));
        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        when(roots.findById(ROOT_ID)).thenReturn(Optional.of(new LibraryRoot(
                ROOT_ID, "main", tempDir.toString(), tempDir.toRealPath().toString(),
                LibraryRoot.RootStatus.ONLINE, true, true, true, true, 10_000L, OffsetDateTime.now(), null)));
        BookUploadProcessor processor = new BookUploadProcessor(
                uploads, roots, mock(CatalogIngestionRepository.class), new FileInspector(),
                new BookMetadataExtractor(), mock(MetadataEnrichmentService.class), mock(AiSettingsService.class));
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        processor.process(uploadId);
        verify(uploads).failed(uploadId, "INSPECTION_FAILED", "Uploaded file is incomplete");

        HumiteProperties props = new HumiteProperties(null, null, null, null, null, null, null, null, null, null, null);
        RolePermissionService permissions = mock(RolePermissionService.class);
        HumiteUser owner = new HumiteUser(OWNER_ID, "owner", "Owner", "hash", UserRole.OWNER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(permissions.actor(OWNER)).thenReturn(owner);
        UploadPrecheckService precheck = new UploadPrecheckService(uploads, mock(BookRepository.class), permissions, props);
        ApiException badPrecheck = assertThrows(ApiException.class, () -> precheck.check("bad", 10, OWNER));
        assertEquals("INVALID_UPLOAD_PRECHECK", badPrecheck.code());
        assertEquals("Invalid file fingerprint or size.",
                HumiteMessages.defaultInstance().get(Locale.ENGLISH, badPrecheck.messageKey(), badPrecheck.messageArgs()));

        UserRepository users = mock(UserRepository.class);
        when(users.findByUsername("owner")).thenReturn(Optional.of(owner));
        BookUploadService uploadService = new BookUploadService(
                uploads, processor, mock(MetadataEnrichmentService.class), mock(AiMetadataService.class),
                mock(AiSettingsService.class), roots, mock(CatalogIngestionRepository.class), users,
                new FileInspector(), new FileFingerprints(), new PathPolicy(), props,
                mock(AuditService.class), new JsonMapper(), mock(DisplayCatalogService.class));
        ApiException badCommitKey = assertThrows(ApiException.class,
                () -> uploadService.commit(uploadId, " ", false, OWNER));
        assertEquals("IDEMPOTENCY_KEY_REQUIRED", badCommitKey.code());
        assertEquals("A valid Idempotency-Key header is required to commit an upload.",
                HumiteMessages.defaultInstance().get(Locale.ENGLISH, badCommitKey.messageKey(), badCommitKey.messageArgs()));
    }

    @Test
    void corruptEpubInspectionFailureIsLocalizedInZhCnAndEn() throws Exception {
        UUID zhUploadId = UUID.randomUUID();
        UUID enUploadId = UUID.randomUUID();
        Path rootDir = tempDir.toRealPath();
        Path zhStageDir = rootDir.resolve(".humite-staging/uploads/" + zhUploadId);
        Path enStageDir = rootDir.resolve(".humite-staging/uploads/" + enUploadId);
        java.nio.file.Files.createDirectories(zhStageDir);
        java.nio.file.Files.createDirectories(enStageDir);
        byte[] corruptBytes = "this-is-not-a-zip-epub-archive".getBytes(StandardCharsets.UTF_8);
        java.nio.file.Files.write(zhStageDir.resolve("book.part"), corruptBytes);
        java.nio.file.Files.write(enStageDir.resolve("book.part"), corruptBytes);

        BookUploadRepository uploads = mock(BookUploadRepository.class);
        when(uploads.find(zhUploadId)).thenReturn(Optional.of(new UploadEntity(
                zhUploadId, OWNER_ID, ROOT_ID, "main", "corrupt.epub",
                ".humite-staging/uploads/" + zhUploadId + "/book.part",
                BookFormat.EPUB, corruptBytes.length, corruptBytes.length, "sha256:corrupt-zh",
                BookUploadStatus.INSPECTING, false, false, false,
                null, null, List.of(), null, null, null, null, List.of(), null, null, null, null, null,
                OffsetDateTime.now().plusHours(1), OffsetDateTime.now(), OffsetDateTime.now())));
        when(uploads.find(enUploadId)).thenReturn(Optional.of(new UploadEntity(
                enUploadId, OWNER_ID, ROOT_ID, "main", "corrupt.epub",
                ".humite-staging/uploads/" + enUploadId + "/book.part",
                BookFormat.EPUB, corruptBytes.length, corruptBytes.length, "sha256:corrupt-en",
                BookUploadStatus.INSPECTING, false, false, false,
                null, null, List.of(), null, null, null, null, List.of(), null, null, null, null, null,
                OffsetDateTime.now().plusHours(1), OffsetDateTime.now(), OffsetDateTime.now())));

        LibraryRootRepository roots = mock(LibraryRootRepository.class);
        when(roots.findById(ROOT_ID)).thenReturn(Optional.of(new LibraryRoot(
                ROOT_ID, "main", rootDir.toString(), rootDir.toString(),
                LibraryRoot.RootStatus.ONLINE, true, true, true, true, 10_000_000L, OffsetDateTime.now(), null)));

        BookUploadProcessor processor = new BookUploadProcessor(
                uploads, roots, mock(CatalogIngestionRepository.class), new FileInspector(),
                new BookMetadataExtractor(), mock(MetadataEnrichmentService.class), mock(AiSettingsService.class));

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        processor.process(zhUploadId);
        ArgumentCaptor<String> zhDetail = ArgumentCaptor.forClass(String.class);
        verify(uploads).failed(eq(zhUploadId), eq("INSPECTION_FAILED"), zhDetail.capture());
        assertThat(zhDetail.getValue())
                .isEqualTo("EPUB 文件损坏或不是有效的 ZIP 压缩格式。")
                .doesNotContain("zip END header not found");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        processor.process(enUploadId);
        ArgumentCaptor<String> enDetail = ArgumentCaptor.forClass(String.class);
        verify(uploads).failed(eq(enUploadId), eq("INSPECTION_FAILED"), enDetail.capture());
        assertThat(enDetail.getValue())
                .isEqualTo("The EPUB file is corrupted or not a valid ZIP archive.")
                .doesNotContain("zip END header not found");
    }

    @Test
    void uploadAsyncDecoratorMaterializesLocaleBeforeRequestRecyclingAndIsolatesWorkers() throws Exception {
        Method execMethod = UploadAsyncConfig.class.getDeclaredMethod("bookUploadExecutor");
        execMethod.setAccessible(true);
        ThreadPoolTaskExecutor executor = (ThreadPoolTaskExecutor) execMethod.invoke(new UploadAsyncConfig());
        try {
            AtomicBoolean recycled = new AtomicBoolean(false);
            MockHttpServletRequest backing = new MockHttpServletRequest("PUT", "/api/v1/book-uploads/1/content");
            backing.addHeader("X-Humite-Locale", "en");
            backing.setAttribute(RequestLocaleResolver.RESOLVED_LOCALE_ATTRIBUTE, Locale.ENGLISH);
            HttpServletRequest facade = (HttpServletRequest) Proxy.newProxyInstance(
                    HttpServletRequest.class.getClassLoader(),
                    new Class<?>[] {HttpServletRequest.class},
                    (proxy, method, args) -> {
                        if (recycled.get()) {
                            throw new IllegalStateException(
                                    "The request object has been recycled and is no longer associated with this facade");
                        }
                        return method.invoke(backing, args);
                    });
            ServletRequestAttributes attrs = new ServletRequestAttributes(facade);
            RequestLocaleResolver resolver = RequestLocaleResolver.defaultInstance();

            RequestContextHolder.setRequestAttributes(attrs);
            HumiteLocaleFilter.bindLocale(Locale.ENGLISH);
            LocaleContextHolder.setLocaleContext(() -> resolver.resolveLocale(facade));

            CountDownLatch releaseWorker = new CountDownLatch(1);
            AtomicReference<RequestAttributes> workerAttrs = new AtomicReference<>();
            AtomicReference<Locale> workerActiveLocale = new AtomicReference<>();
            AtomicReference<Locale> workerContextLocale = new AtomicReference<>();
            AtomicReference<Locale> workerMessagesLocale = new AtomicReference<>();
            AtomicReference<ExtractedBook> workerBook = new AtomicReference<>();
            CompletableFuture<Void> task1 = new CompletableFuture<>();

            executor.execute(() -> {
                try {
                    releaseWorker.await(5, TimeUnit.SECONDS);
                    workerAttrs.set(RequestContextHolder.getRequestAttributes());
                    workerActiveLocale.set(HumiteLocaleFilter.activeLocale());
                    workerContextLocale.set(LocaleContextHolder.getLocale());
                    workerMessagesLocale.set(HumiteMessages.defaultInstance().currentLocale());
                    workerBook.set(new ExtractedBook("  ", null, List.of(), List.of(), null, null, null, null, null,
                            null, null, List.of(), null, null, null));
                    task1.complete(null);
                } catch (Throwable ex) {
                    task1.completeExceptionally(ex);
                }
            });

            attrs.requestCompleted();
            recycled.set(true);
            RequestContextHolder.resetRequestAttributes();
            HumiteLocaleFilter.restoreLocale(null);
            LocaleContextHolder.resetLocaleContext();
            releaseWorker.countDown();

            task1.get(5, TimeUnit.SECONDS);
            assertThat(workerAttrs.get()).isNull();
            assertEquals(Locale.ENGLISH, workerActiveLocale.get());
            assertEquals(Locale.ENGLISH, workerContextLocale.get());
            assertEquals(Locale.ENGLISH, workerMessagesLocale.get());
            assertEquals("Untitled Book", workerBook.get().title());
            assertEquals(List.of("Unknown Author"), workerBook.get().authors());

            CompletableFuture<ExtractedBook> task2 = new CompletableFuture<>();
            HumiteLocaleFilter.bindLocale(Locale.SIMPLIFIED_CHINESE);
            LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
            executor.execute(() -> {
                try {
                    task2.complete(new ExtractedBook("  ", null, List.of(), List.of(), null, null, null, null, null,
                            null, null, List.of(), null, null, null));
                } catch (Throwable ex) {
                    task2.completeExceptionally(ex);
                }
            });
            HumiteLocaleFilter.restoreLocale(null);
            LocaleContextHolder.resetLocaleContext();
            ExtractedBook zhBook = task2.get(5, TimeUnit.SECONDS);
            assertEquals("未命名藏书", zhBook.title());
            assertEquals(List.of("未知作者"), zhBook.authors());

            CompletableFuture<Locale> task3Active = new CompletableFuture<>();
            CompletableFuture<Locale> task3Resolved = new CompletableFuture<>();
            executor.execute(() -> {
                task3Active.complete(HumiteLocaleFilter.activeLocale());
                task3Resolved.complete(HumiteMessages.defaultInstance().currentLocale());
            });
            assertThat(task3Active.get(5, TimeUnit.SECONDS)).isNull();
            assertEquals(Locale.SIMPLIFIED_CHINESE, task3Resolved.get(5, TimeUnit.SECONDS));
        } finally {
            executor.shutdown();
        }
    }

    @Test
    void uploadAsyncDecoratorIsolatesDirtyWorkerThreadAndRestoresPreviousState() throws Exception {
        Method execMethod = UploadAsyncConfig.class.getDeclaredMethod("bookUploadExecutor");
        execMethod.setAccessible(true);
        ThreadPoolTaskExecutor executor = (ThreadPoolTaskExecutor) execMethod.invoke(new UploadAsyncConfig());
        try {
            Field decoratorField = ThreadPoolTaskExecutor.class.getDeclaredField("taskDecorator");
            decoratorField.setAccessible(true);
            TaskDecorator decorator = (TaskDecorator) decoratorField.get(executor);

            // Capture no locale on submitting thread
            RequestContextHolder.resetRequestAttributes();
            HumiteLocaleFilter.restoreLocale(null);
            LocaleContextHolder.resetLocaleContext();
            Runnable decorated = decorator.decorate(() -> {
                assertThat(RequestContextHolder.getRequestAttributes()).isNull();
                assertThat(HumiteLocaleFilter.activeLocale()).isNull();
                assertThat(LocaleContextHolder.getLocaleContext()).isNull();
                assertEquals(Locale.SIMPLIFIED_CHINESE, HumiteMessages.defaultInstance().currentLocale());
            });

            HttpServletRequest recycledRequest = (HttpServletRequest) Proxy.newProxyInstance(
                    HttpServletRequest.class.getClassLoader(),
                    new Class<?>[] {HttpServletRequest.class},
                    (proxy, method, args) -> {
                        throw new IllegalStateException(
                                "The request object has been recycled and is no longer associated with this facade");
                    });
            ServletRequestAttributes dirtyAttrs = new ServletRequestAttributes(recycledRequest);
            RequestContextHolder.setRequestAttributes(dirtyAttrs);
            HumiteLocaleFilter.bindLocale(Locale.ENGLISH);
            LocaleContextHolder.setLocale(Locale.ENGLISH);

            decorated.run();

            assertThat(RequestContextHolder.getRequestAttributes()).isSameAs(dirtyAttrs);
            assertEquals(Locale.ENGLISH, HumiteLocaleFilter.activeLocale());
            assertEquals(Locale.ENGLISH, LocaleContextHolder.getLocale());
        } finally {
            executor.shutdown();
        }
    }

    private static HttpResponse<InputStream> testResponse(HttpRequest request, int status, String body) {
        return new HttpResponse<>() {
            @Override public int statusCode() { return status; }
            @Override public HttpRequest request() { return request; }
            @Override public Optional<HttpResponse<InputStream>> previousResponse() { return Optional.empty(); }
            @Override public HttpHeaders headers() { return HttpHeaders.of(Map.of(), (n, v) -> true); }
            @Override public InputStream body() { return new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)); }
            @Override public Optional<SSLSession> sslSession() { return Optional.empty(); }
            @Override public java.net.URI uri() { return request.uri(); }
            @Override public HttpClient.Version version() { return HttpClient.Version.HTTP_1_1; }
        };
    }
}
