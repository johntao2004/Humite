package com.elexvx.humite.articles;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.core5.http.ClassicHttpRequest;
import org.apache.hc.core5.http.io.HttpClientResponseHandler;
import org.apache.hc.core5.http.message.BasicClassicHttpResponse;
import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.jooq.tools.jdbc.MockConnection;
import org.jooq.tools.jdbc.MockResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.json.JsonMapper;

class ArticleI18nTest {
    private static final UUID OWNER_ID = UUID.fromString("00000000-0000-0000-0000-000000000401");
    private static final Principal OWNER = () -> "owner";

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void fetchStreamAndBatchImportStreamLocalizeNdjsonEventsInZhCnAndEn() throws Exception {
        String urlOne = "https://example.test/one";
        String urlTwo = "https://example.test/two";
        String html = "<html><body><h1>Stream Title</h1><article><p>Body text.</p></article></body></html>";
        PublicWebFetcher fetcher = mock(PublicWebFetcher.class);
        when(fetcher.get(eq(urlOne), eq(ArticleService.MAX_CAPTURE_HTML_BYTES)))
                .thenReturn(new PublicWebFetcher.Download(html.getBytes(StandardCharsets.UTF_8), "text/html; charset=UTF-8", urlOne));
        when(fetcher.get(eq(urlTwo), eq(ArticleService.MAX_CAPTURE_HTML_BYTES)))
                .thenThrow(ApiException.localizedBadRequest("FETCH_TIMEOUT", "error.article.fetch_timeout"));

        ArticleService service = new ArticleService(emptyDatabase(), ownerRepository(), fetcher, null, null, new JsonMapper()) {
            @Override
            public Map<String, Object> save(UUID id, Draft input, Principal principal) {
                return Map.of("id", UUID.randomUUID().toString(), "title", input.title());
            }
        };
        ArticleController controller = new ArticleController(service);
        MockMvc mvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        MvcResult enFetch = mvc.perform(post("/api/v1/articles/fetch-stream")
                        .principal(OWNER)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\":\"" + urlOne + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String enFetchBody = enFetch.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(enFetchBody).contains("Requesting page: " + urlOne);
        assertThat(enFetchBody).contains("Capture complete, opening preview...");

        MvcResult zhFetch = mvc.perform(post("/api/v1/articles/fetch-stream")
                        .principal(OWNER)
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\":\"" + urlOne + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String zhFetchBody = zhFetch.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(zhFetchBody).contains("正在请求网页：" + urlOne);
        assertThat(zhFetchBody).contains("读取完成，正在打开预览…");

        MvcResult enErrorFetch = mvc.perform(post("/api/v1/articles/fetch-stream")
                        .principal(OWNER)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"url\":\"" + urlTwo + "\"}"))
                .andExpect(status().isOk())
                .andReturn();
        assertThat(enErrorFetch.getResponse().getContentAsString(StandardCharsets.UTF_8))
                .contains("Fetch timed out. Please try again later or import manually.");

        MvcResult enBatch = mvc.perform(post("/api/v1/articles/batch-import-stream")
                        .principal(OWNER)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"urls\":[\"" + urlOne + "\",\"" + urlTwo + "\"],\"visibility\":\"PUBLIC\",\"tags\":\"\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String enBatchBody = enBatch.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(enBatchBody).contains("Requesting item 1/2: " + urlOne);
        assertThat(enBatchBody).contains("Completed item 1/2: Stream Title");
        assertThat(enBatchBody).contains("Item 2/2 failed: Fetch timed out. Please try again later or import manually.");
        assertThat(enBatchBody).contains("Batch import completed.");

        MvcResult zhBatch = mvc.perform(post("/api/v1/articles/batch-import-stream")
                        .principal(OWNER)
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"urls\":[\"" + urlOne + "\",\"" + urlTwo + "\"],\"visibility\":\"PUBLIC\",\"tags\":\"\"}"))
                .andExpect(status().isOk())
                .andReturn();
        String zhBatchBody = zhBatch.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(zhBatchBody).contains("正在请求第 1/2 篇：" + urlOne);
        assertThat(zhBatchBody).contains("已完成第 1/2 篇：《Stream Title》");
        assertThat(zhBatchBody).contains("第 2/2 篇失败：抓取超时，请稍后重试或手动导入。");
        assertThat(zhBatchBody).contains("批量导入已完成。");

        mvc.perform(post("/api/v1/articles/batch-import")
                        .principal(OWNER)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"urls\":[\"https://example.test/a\"],\"visibility\":\"INVALID\",\"tags\":\"\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VISIBILITY"))
                .andExpect(jsonPath("$.detail").value("Invalid visibility setting."));
    }

    @Test
    void articleCleanPlaceholdersPublicWebFetcherCollectionsAndNotesLocalizeBilingually() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        PublicWebFetcher fetcher = mock(PublicWebFetcher.class);
        when(fetcher.get(eq("https://cdn.example.test/fail.png"), anyInt()))
                .thenThrow(new IllegalStateException("offline"));
        ArticleService service = new ArticleService(emptyDatabase(), ownerRepository(), fetcher, null, null, new JsonMapper()) {
            @Override
            public UUID asset(byte[] bytes, Principal principal) throws IOException {
                return UUID.fromString("00000000-0000-4000-8000-000000000099");
            }
        };

        String svgHtml = "<svg xmlns='http://www.w3.org/2000/svg' width='60' height='40' aria-roledescription='flowchart'>"
                + "<rect width='60' height='40'/></svg><img src='https://cdn.example.test/fail.png'>";
        String zhCleaned = service.clean(svgHtml, "https://example.test", OWNER, Locale.SIMPLIFIED_CHINESE);
        assertThat(zhCleaned).contains("alt=\"文章流程图\"", "[图片未能导入]");
        String enCleaned = service.clean(svgHtml, "https://example.test", OWNER, Locale.ENGLISH);
        assertThat(enCleaned).contains("alt=\"Article flowchart\"", "[Image failed to import]");

        var client = mock(CloseableHttpClient.class);
        when(client.execute(org.mockito.ArgumentMatchers.any(ClassicHttpRequest.class),
                org.mockito.ArgumentMatchers.<HttpClientResponseHandler<PublicWebFetcher.Download>>any()))
                .thenAnswer(invocation -> {
                    HttpClientResponseHandler<PublicWebFetcher.Download> handler = invocation.getArgument(1);
                    try (var resp = new BasicClassicHttpResponse(503)) {
                        return handler.handleResponse(resp);
                    }
                });
        ApiException http503 = assertThrows(ApiException.class,
                () -> new PublicWebFetcher(() -> client).get("https://example.test/page", 100));
        assertEquals("FETCH_HTTP_ERROR", http503.code());
        assertEquals("目标网站返回 HTTP 503，暂时无法抓取。",
                messages.get(Locale.SIMPLIFIED_CHINESE, http503.messageKey(), http503.messageArgs()));
        assertEquals("Target site returned HTTP 503 and could not be fetched.",
                messages.get(Locale.ENGLISH, http503.messageKey(), http503.messageArgs()));

        ArticleCollectionService collections = new ArticleCollectionService(
                mock(ArticleCollectionRepository.class), ownerRepository());
        ApiException badQuery = assertThrows(ApiException.class,
                () -> collections.list("a".repeat(201), OWNER));
        assertEquals("COLLECTION_QUERY_TOO_LONG", badQuery.code());
        assertEquals("合集搜索词不能超过 200 个字符。",
                messages.get(Locale.SIMPLIFIED_CHINESE, badQuery.messageKey(), badQuery.messageArgs()));
        assertEquals("Collection search query cannot exceed 200 characters.",
                messages.get(Locale.ENGLISH, badQuery.messageKey(), badQuery.messageArgs()));

        ApiException badTitle = assertThrows(ApiException.class,
                () -> collections.create("   ", "", "PRIVATE", OWNER));
        assertEquals("COLLECTION_TITLE_INVALID", badTitle.code());
        assertEquals("Collection title is required and cannot exceed 240 characters.",
                messages.get(Locale.ENGLISH, badTitle.messageKey(), badTitle.messageArgs()));

        ArticleNotesService notes = new ArticleNotesService(emptyDatabase(), ownerRepository(), new JsonMapper());
        ApiException unauthNotes = assertThrows(ApiException.class, () -> notes.notes(null));
        assertEquals("AUTH_REQUIRED", unauthNotes.code());
        assertEquals("请先登录。",
                messages.get(Locale.SIMPLIFIED_CHINESE, unauthNotes.messageKey(), unauthNotes.messageArgs()));
        assertEquals("Please sign in first.",
                messages.get(Locale.ENGLISH, unauthNotes.messageKey(), unauthNotes.messageArgs()));

        ApiException aiDisabled = assertThrows(ApiException.class, () -> service.generate(UUID.randomUUID(), OWNER));
        assertEquals("ARTICLE_AI_DISABLED", aiDisabled.code());
        assertEquals("Article AI features have been disabled.",
                messages.get(Locale.ENGLISH, aiDisabled.messageKey(), aiDisabled.messageArgs()));
    }

    private static UserRepository ownerRepository() {
        HumiteUser owner = new HumiteUser(OWNER_ID, "owner", "Owner", "hash", UserRole.OWNER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        UserRepository users = mock(UserRepository.class);
        when(users.findByUsername("owner")).thenReturn(Optional.of(owner));
        return users;
    }

    private static DSLContext emptyDatabase() {
        DSLContext db = DSL.using(SQLDialect.POSTGRES);
        return DSL.using(new MockConnection(context -> new MockResult[]{
                new MockResult(0, db.newResult(DSL.field("id", UUID.class), DSL.field("source_url", String.class)))
        }), SQLDialect.POSTGRES);
    }
}
