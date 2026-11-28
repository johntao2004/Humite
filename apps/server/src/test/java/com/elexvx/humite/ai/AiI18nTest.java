package com.elexvx.humite.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.articles.ArticleCollectionService;
import com.elexvx.humite.articles.ArticleService;
import com.elexvx.humite.audit.AuditService;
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
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.config.HumiteProperties.AiProvider;
import com.elexvx.humite.config.HumiteProperties.AiProviderType;
import com.elexvx.humite.filemanagement.infrastructure.BookTextSampler;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
import com.elexvx.humite.ingestion.upload.BookUploadModels.MetadataDraft;
import com.elexvx.humite.ingestion.upload.BookUploadRepository;
import com.elexvx.humite.ingestion.upload.BookUploadService;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

class AiI18nTest {
    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void providerLabelsLocalizeDefaultBuiltInsAndPreserveCustomLabelsViaHttp() throws Exception {
        var defaults = List.of(
                new AiProvider("openai", "OpenAI", AiProviderType.OPENAI_COMPATIBLE, true, "https://api.openai.com/v1", "k1", "gpt-4o-mini"),
                new AiProvider("zhipu", "智谱", AiProviderType.OPENAI_COMPATIBLE, false, "https://open.bigmodel.cn/api/paas/v4/", "", "glm-4.7-flash"),
                new AiProvider("qwen", "通义千问", AiProviderType.OPENAI_COMPATIBLE, false, "https://dashscope.aliyuncs.com/compatible-mode/v1", "", "qwen-plus"),
                new AiProvider("ollama", "Ollama（本地）", AiProviderType.OPENAI_COMPATIBLE, false, "http://127.0.0.1:11434/v1", "", "qwen3"),
                new AiProvider("custom-zhipu", "My Custom Zhipu", AiProviderType.OPENAI_COMPATIBLE, false, "https://example.com/v1", "", "m1")
        );
        var properties = new HumiteProperties(null, null, null, null, null, null, null, null, null, null,
                new HumiteProperties.Ai(true, true, 4, Duration.ofSeconds(10), defaults, "test-ai-key"));
        var repository = mock(AiSettingsRepository.class);
        when(repository.global()).thenReturn(Optional.empty());
        // Stored DB canonical labels ("Zhipu", "通义千问", "Ollama (Local)") should follow UI locale,
        // while custom user labels ("My Custom Zhipu") remain untouched.
        when(repository.providers()).thenReturn(List.of(
                new AiSettingsRepository.ProviderSettings("zhipu", "Zhipu", AiProviderType.OPENAI_COMPATIBLE, true, "https://open.bigmodel.cn/api/paas/v4/", "", "glm-4.7-flash"),
                new AiSettingsRepository.ProviderSettings("qwen", "通义千问", AiProviderType.OPENAI_COMPATIBLE, true, "https://dashscope.aliyuncs.com/compatible-mode/v1", "", "qwen-plus"),
                new AiSettingsRepository.ProviderSettings("ollama", "Ollama (Local)", AiProviderType.OPENAI_COMPATIBLE, true, "http://127.0.0.1:11434/v1", "", "qwen3"),
                new AiSettingsRepository.ProviderSettings("custom-zhipu", "My Custom Zhipu", AiProviderType.OPENAI_COMPATIBLE, false, "https://example.com/v1", "", "m1")
        ));
        var settings = new AiSettingsService(properties, repository, new AiSettingsCrypto(properties),
                mock(UserRepository.class), mock(AuditService.class));
        var metadata = new AiMetadataService(settings, mock(BookUploadRepository.class), new JsonMapper(), (org.springframework.beans.factory.ObjectProvider<HumiteMessages>) null);

        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AiController(metadata, settings))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        mvc.perform(get("/api/v1/ai/settings").header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.providers[?(@.id=='zhipu')].label").value("智谱"))
                .andExpect(jsonPath("$.providers[?(@.id=='qwen')].label").value("通义千问"))
                .andExpect(jsonPath("$.providers[?(@.id=='ollama')].label").value("Ollama（本地）"))
                .andExpect(jsonPath("$.providers[?(@.id=='custom-zhipu')].label").value("My Custom Zhipu"));

        mvc.perform(get("/api/v1/ai/settings").header("X-Humite-Locale", "en"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.providers[?(@.id=='zhipu')].label").value("Zhipu"))
                .andExpect(jsonPath("$.providers[?(@.id=='qwen')].label").value("Qwen"))
                .andExpect(jsonPath("$.providers[?(@.id=='ollama')].label").value("Ollama (Local)"))
                .andExpect(jsonPath("$.providers[?(@.id=='custom-zhipu')].label").value("My Custom Zhipu"));

        mvc.perform(get("/api/v1/ai/providers").header("X-Humite-Locale", "en"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.id=='zhipu')].label").value("Zhipu"))
                .andExpect(jsonPath("$.items[?(@.id=='qwen')].label").value("Qwen"))
                .andExpect(jsonPath("$.items[?(@.id=='ollama')].label").value("Ollama (Local)"));
    }

    @Test
    @SuppressWarnings("unchecked")
    void aiMetadataMatchErrorsAndTestEndpointLocalizeInChineseAndEnglish() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        var propertiesDisabled = new HumiteProperties(null, null, null, null, null, null, null, null, null, null,
                new HumiteProperties.Ai(false, true, 4, Duration.ofSeconds(5), List.of(), "test-ai-key"));
        var disabledService = new AiMetadataService(propertiesDisabled, mock(BookUploadRepository.class), new JsonMapper());
        var draft = new MetadataDraft("Title", null, List.of("未知作者", "Unknown Author", "Real Author"), List.of(),
                "en", null, null, null, null, null, null, List.of(), null, null, Map.of(), "book.epub");

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        assertThat(disabledService.match(draft, List.of(), null).errors()).containsExactly("AI 功能未启用");
        assertThat(disabledService.match(draft, List.of(), "zhipu").errors()).containsExactly("AI 功能未启用");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        assertThat(disabledService.match(draft, List.of(), null).errors()).containsExactly("AI service is not enabled");

        var http = mock(HttpClient.class);
        var response = (HttpResponse<Object>) mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"content\":\"{\\\"candidates\\\":[{\\\"title\\\":\\\"Sample\\\",\\\"confidence\\\":0.9,\\\"reason\\\":\\\"ok\\\"}]}\"}}]}");
        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);

        var zhipuProvider = new AiProvider("zhipu", "智谱", AiProviderType.OPENAI_COMPATIBLE, true,
                "https://open.bigmodel.cn/api/paas/v4/", "key", "glm-4.7-flash");
        var enabledProperties = new HumiteProperties(null, null, null, null, null, null, null, null, null, null,
                new HumiteProperties.Ai(true, true, 4, Duration.ofSeconds(5), List.of(zhipuProvider), "test-ai-key"));
        var enabledService = new AiMetadataService(enabledProperties, mock(BookUploadRepository.class), new JsonMapper(), http);

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        var matchResult = enabledService.match(draft, List.of(), null);
        assertEquals(1, matchResult.candidates().size());
        assertEquals("Zhipu", matchResult.candidates().getFirst().providerLabel());
        assertEquals(List.of("Real Author"), matchResult.candidates().getFirst().authors());

        var notFoundMatch = enabledService.match(draft, List.of(), "missing");
        assertThat(notFoundMatch.errors()).containsExactly("Configured AI provider not found: missing");

        ApiException badUrl = assertThrows(ApiException.class,
                () -> enabledService.validateOutboundUri(URI.create("http://api.openai.com/v1")));
        assertEquals("AI_BASE_URL_INVALID", badUrl.code());
        assertEquals("Non-local AI provider URLs must use HTTPS.",
                messages.get(Locale.ENGLISH, badUrl.messageKey(), badUrl.messageArgs()));
        assertEquals("非本地 AI 平台地址必须使用 HTTPS。",
                messages.get(Locale.SIMPLIFIED_CHINESE, badUrl.messageKey(), badUrl.messageArgs()));

        var mockAi = mock(AiMetadataService.class);
        when(mockAi.generateStructured(anyString(), anyMap()))
                .thenReturn(new AiMetadataService.StructuredResult("Zhipu", "glm-4.7-flash", new JsonMapper().valueToTree(Map.of("text", "wrong"))));
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AiController(mockAi, mock(AiSettingsService.class)))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        mvc.perform(post("/api/v1/ai/test").header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("AI_RESULT_INVALID"))
                .andExpect(jsonPath("$.detail").value("平台已响应，但未返回预期格式。"));

        mvc.perform(post("/api/v1/ai/test").header("X-Humite-Locale", "en"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("AI_RESULT_INVALID"))
                .andExpect(jsonPath("$.detail").value("The provider responded, but did not return the expected format."));
    }

    @Test
    void assistanceClassificationAndKnowledgeServicesLocalizeInChineseAndEnglish() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        UUID id = UUID.randomUUID();
        var principal = (java.security.Principal) () -> "member";
        var member = new HumiteUser(UUID.randomUUID(), "member", "Member", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);

        var ai = mock(AiMetadataService.class);
        when(ai.hasAvailableProvider(null)).thenReturn(true);
        var permissions = mock(RolePermissionService.class);
        when(permissions.actor(principal)).thenReturn(member);
        when(permissions.snapshot(principal)).thenReturn(new RolePermissionService.Snapshot(UserRole.MEMBER, 1L, Set.of("notes.edit")));

        var assistance = new AiAssistanceService(ai, permissions, mock(BookRepository.class),
                mock(KnowledgeTextGateway.class), mock(ArticleService.class), mock(ArticleCollectionService.class));

        MockMvc assistanceMvc = MockMvcBuilders.standaloneSetup(new AiAssistanceController(assistance))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        assistanceMvc.perform(post("/api/v1/ai/assistance")
                        .principal(principal)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"source\":\"BOOK\",\"id\":\"" + id + "\",\"action\":\"SUMMARY\",\"consent\":true}"))
                .andExpect(status().isGone())
                .andExpect(jsonPath("$.code").value("BOOK_AI_DISABLED"))
                .andExpect(jsonPath("$.detail").value("Book AI assistance has been disabled."));

        when(ai.generateStructured(anyString(), anyMap())).thenReturn(new AiMetadataService.StructuredResult(
                "OpenAI", "gpt-4o-mini", new ObjectMapper().valueToTree(Map.of("text", "Polished text", "evidence", List.of()))));
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        var draftResult = assistance.assist(new AiAssistanceController.Input(
                AiAssistanceService.SourceType.NOTE_DRAFT, null, AiAssistanceService.Action.POLISH, null, "My draft", true), principal);
        assertEquals("Current Draft", draftResult.sourceTitle());
        assertThat(draftResult.coverage()).contains("Current draft only");
        ArgumentCaptor<String> draftPrompt = ArgumentCaptor.forClass(String.class);
        verify(ai).generateStructured(draftPrompt.capture(), anyMap());
        assertThat(draftPrompt.getValue())
                .contains("use English and concise Markdown")
                .doesNotContainPattern("[\\u4e00-\\u9fff]");

        var books = mock(BookRepository.class);
        when(books.exists(id)).thenReturn(true);
        BookFile bookFile = new BookFile(UUID.randomUUID(), id, UUID.randomUUID(), "book.pdf", BookFormat.PDF,
                BookFileStatus.AVAILABLE, 100L, OffsetDateTime.now(), "sha256:1", false, false, false);
        when(books.findPreferredFile(id)).thenReturn(Optional.of(bookFile));
        var texts = mock(KnowledgeTextGateway.class);
        var sample = new BookTextSampler.Sample(List.of(new BookTextSampler.Passage("page:1", "Freshwater ecology study.")), 4);
        when(texts.sample(bookFile)).thenReturn(sample, sample);

        var classification = new AiBookClassificationService(ai, permissions, books, texts, mock(BookUploadService.class));
        when(ai.generateStructured(anyString(), anyMap())).thenReturn(
                new AiMetadataService.StructuredResult("OpenAI", "gpt-4o-mini",
                        new ObjectMapper().valueToTree(Map.of("items", List.of(Map.of("value", "nor", "label", "挪威语"))))));
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        var termsEn = classification.suggestTerms(new AiMetadataTermsController.Input(
                com.elexvx.humite.catalog.terms.MetadataTermKind.LANGUAGE,
                AiBookClassificationService.Source.BOOK, id, true), principal);
        assertThat(termsEn.items()).containsExactly(new AiBookClassificationService.TermValue("no", "Norwegian"));

        when(texts.sample(bookFile)).thenReturn(sample, sample);
        when(ai.generateStructured(anyString(), anyMap())).thenReturn(
                new AiMetadataService.StructuredResult("OpenAI", "gpt-4o-mini",
                        new ObjectMapper().valueToTree(Map.of("roots", List.of("P")))),
                new AiMetadataService.StructuredResult("OpenAI", "gpt-4o-mini",
                        new ObjectMapper().valueToTree(Map.of("subjects", List.of(), "tags", List.of()))));
        var classificationForClassify = new AiBookClassificationService(ai, permissions, books, texts, mock(BookUploadService.class));
        var classResultEn = classificationForClassify.classify(
                new AiBookClassificationController.Input(AiBookClassificationService.Source.BOOK, id, true), principal);
        assertThat(classResultEn.coverage()).contains("1/4", "does not represent the full text");

        var knowledge = new AiBookKnowledgeService(ai, permissions, books, texts, mock(BookUploadService.class));
        ApiException noConsent = assertThrows(ApiException.class, () -> knowledge.generate(
                new AiBookKnowledgeController.Input(AiBookClassificationService.Source.BOOK, id, false), principal));
        assertEquals("AI_CONSENT_REQUIRED", noConsent.code());
        assertEquals("Please confirm sending sampled body text to the configured AI provider.",
                messages.get(Locale.ENGLISH, noConsent.messageKey(), noConsent.messageArgs()));
        assertEquals("请确认将采样正文发送给已配置的 AI 平台。",
                messages.get(Locale.SIMPLIFIED_CHINESE, noConsent.messageKey(), noConsent.messageArgs()));
    }

    @Test
    @SuppressWarnings("unchecked")
    void aiClassificationAndMetadataPromptsFollowActiveLocale() throws Exception {
        UUID id = UUID.randomUUID();
        var principal = (java.security.Principal) () -> "member";
        var member = new HumiteUser(UUID.randomUUID(), "member", "Member", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        var permissions = mock(RolePermissionService.class);
        when(permissions.actor(principal)).thenReturn(member);
        when(permissions.snapshot(principal)).thenReturn(new RolePermissionService.Snapshot(UserRole.MEMBER, 1L, Set.of("notes.edit")));

        var books = mock(BookRepository.class);
        when(books.exists(id)).thenReturn(true);
        BookFile bookFile = new BookFile(UUID.randomUUID(), id, UUID.randomUUID(), "book.pdf", BookFormat.PDF,
                BookFileStatus.AVAILABLE, 100L, OffsetDateTime.now(), "sha256:1", false, false, false);
        when(books.findPreferredFile(id)).thenReturn(Optional.of(bookFile));
        var texts = mock(KnowledgeTextGateway.class);
        var sample = new BookTextSampler.Sample(List.of(new BookTextSampler.Passage("page:1", "Freshwater ecology study.")), 4);
        when(texts.sample(bookFile)).thenReturn(sample, sample, sample, sample);

        var ai = mock(AiMetadataService.class);
        when(ai.hasAvailableProvider(null)).thenReturn(true);
        when(ai.generateStructured(anyString(), anyMap())).thenReturn(
                new AiMetadataService.StructuredResult("OpenAI", "gpt-4o-mini",
                        new ObjectMapper().valueToTree(Map.of("roots", List.of("P")))),
                new AiMetadataService.StructuredResult("OpenAI", "gpt-4o-mini",
                        new ObjectMapper().valueToTree(Map.of("subjects", List.of(), "tags", List.of()))),
                new AiMetadataService.StructuredResult("OpenAI", "gpt-4o-mini",
                        new ObjectMapper().valueToTree(Map.of("roots", List.of("P")))),
                new AiMetadataService.StructuredResult("OpenAI", "gpt-4o-mini",
                        new ObjectMapper().valueToTree(Map.of("subjects", List.of(), "tags", List.of()))));

        var classification = new AiBookClassificationService(ai, permissions, books, texts, mock(BookUploadService.class));
        var memberZh = new HumiteUser(UUID.randomUUID(), "member_zh", "Member ZH", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(permissions.actor(principal)).thenReturn(member, memberZh);
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        classification.classify(new AiBookClassificationController.Input(AiBookClassificationService.Source.BOOK, id, true), principal);
        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        classification.classify(new AiBookClassificationController.Input(AiBookClassificationService.Source.BOOK, id, true), principal);

        ArgumentCaptor<String> prompts = ArgumentCaptor.forClass(String.class);
        verify(ai, org.mockito.Mockito.times(4)).generateStructured(prompts.capture(), anyMap());
        assertThat(prompts.getAllValues().get(0)).doesNotContainPattern("[\\u4e00-\\u9fff]");
        assertThat(prompts.getAllValues().get(1)).contains("concise English reason").doesNotContainPattern("[\\u4e00-\\u9fff]");
        assertThat(prompts.getAllValues().get(2)).contains("电子书正文");
        assertThat(prompts.getAllValues().get(3)).contains("简洁中文 reason");

        var http = mock(HttpClient.class);
        var response = (HttpResponse<Object>) mock(HttpResponse.class);
        when(response.statusCode()).thenReturn(200);
        when(response.body()).thenReturn("{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"content\":\"{\\\"candidates\\\":[]}\"}}]}");
        when(http.send(any(HttpRequest.class), any(HttpResponse.BodyHandler.class))).thenReturn(response);

        var provider = new AiProvider("openai", "OpenAI", AiProviderType.OPENAI_COMPATIBLE, true,
                "https://api.openai.com/v1", "key", "gpt-4o-mini");
        var props = new HumiteProperties(null, null, null, null, null, null, null, null, null, null,
                new HumiteProperties.Ai(true, true, 4, Duration.ofSeconds(5), List.of(provider), "test-ai-key"));
        var metadataService = new AiMetadataService(props, mock(BookUploadRepository.class), new JsonMapper(), http);
        var draft = new MetadataDraft("Title", null, List.of("Author"), List.of(),
                "en", null, null, null, null, null, null, List.of(), null, null, Map.of(), "book.epub");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        metadataService.match(draft, List.of(), null, true);
        ArgumentCaptor<HttpRequest> httpRequests = ArgumentCaptor.forClass(HttpRequest.class);
        verify(http).send(httpRequests.capture(), any(HttpResponse.BodyHandler.class));
        assertThat(httpRequests.getValue().uri().toString()).contains("/chat/completions");
    }

    @Test
    void aiAssistancePromptsFollowActiveLocaleForNoteDraftAndMetadataDraft() throws Exception {
        var principal = (java.security.Principal) () -> "editor";
        var userEnNote = new HumiteUser(UUID.randomUUID(), "editor1", "Editor 1", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        var userZhNote = new HumiteUser(UUID.randomUUID(), "editor2", "Editor 2", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        var userEnBio = new HumiteUser(UUID.randomUUID(), "editor3", "Editor 3", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        var userZhBio = new HumiteUser(UUID.randomUUID(), "editor4", "Editor 4", "hash", UserRole.MEMBER,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);

        var ai = mock(AiMetadataService.class);
        when(ai.hasAvailableProvider(null)).thenReturn(true);
        when(ai.generateStructured(anyString(), anyMap())).thenReturn(new AiMetadataService.StructuredResult(
                "OpenAI", "gpt-4o-mini",
                new ObjectMapper().valueToTree(Map.of("text", "Response text", "evidence", List.of()))));

        var permissions = mock(RolePermissionService.class);
        when(permissions.actor(principal)).thenReturn(userEnNote, userZhNote, userEnBio, userZhBio);
        when(permissions.snapshot(principal)).thenReturn(
                new RolePermissionService.Snapshot(UserRole.MEMBER, 1L, Set.of("notes.edit", "library.edit")));

        var assistance = new AiAssistanceService(ai, permissions, mock(BookRepository.class),
                mock(KnowledgeTextGateway.class), mock(ArticleService.class), mock(ArticleCollectionService.class));

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        assistance.assist(new AiAssistanceController.Input(
                AiAssistanceService.SourceType.NOTE_DRAFT, null, AiAssistanceService.Action.POLISH,
                null, "My English draft", true), principal);

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        assistance.assist(new AiAssistanceController.Input(
                AiAssistanceService.SourceType.NOTE_DRAFT, null, AiAssistanceService.Action.POLISH,
                null, "我的中文草稿", true), principal);

        MockMvc mvc = MockMvcBuilders.standaloneSetup(new AiAssistanceController(assistance))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        mvc.perform(post("/api/v1/ai/assistance")
                        .principal(principal)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"source\":\"METADATA_DRAFT\",\"action\":\"AUTHOR_BIOGRAPHY\",\"draft\":\"Title: River; Author: Lin\",\"consent\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sourceTitle").value("Current Draft"))
                .andExpect(jsonPath("$.coverage").value("Current draft only; suggestions require manual review and must be saved after adoption."));

        mvc.perform(post("/api/v1/ai/assistance")
                        .principal(principal)
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"source\":\"METADATA_DRAFT\",\"action\":\"AUTHOR_BIOGRAPHY\",\"draft\":\"书名：河岸；作者：林青\",\"consent\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sourceTitle").value("当前草稿"));

        ArgumentCaptor<String> prompts = ArgumentCaptor.forClass(String.class);
        verify(ai, org.mockito.Mockito.times(4)).generateStructured(prompts.capture(), anyMap());

        // 0: NOTE_DRAFT POLISH (en)
        assertThat(prompts.getAllValues().get(0))
                .doesNotContainPattern("[\\u4e00-\\u9fff]")
                .contains("text max 6000 characters; use English and concise Markdown; do not generate HTML")
                .contains("text must state directly 'Available material is insufficient to confirm the author biography'");
        // 1: NOTE_DRAFT POLISH (zh-CN)
        assertThat(prompts.getAllValues().get(1))
                .contains("用中文和简洁 Markdown")
                .contains("现有材料不足以确认作者介绍");
        // 2: METADATA_DRAFT AUTHOR_BIOGRAPHY (en via HTTP X-Humite-Locale)
        assertThat(prompts.getAllValues().get(2))
                .doesNotContainPattern("[\\u4e00-\\u9fff]")
                .contains("text max 6000 characters; use English and concise Markdown; do not generate HTML")
                .contains("text must state directly 'Available material is insufficient to confirm the author biography'");
        // 3: METADATA_DRAFT AUTHOR_BIOGRAPHY (zh-CN via HTTP X-Humite-Locale)
        assertThat(prompts.getAllValues().get(3))
                .contains("用中文和简洁 Markdown")
                .contains("现有材料不足以确认作者介绍");
    }
}
