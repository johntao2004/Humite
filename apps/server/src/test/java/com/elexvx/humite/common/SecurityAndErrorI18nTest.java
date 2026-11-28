package com.elexvx.humite.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.auth.InitializationRequiredFilter;
import com.elexvx.humite.auth.MustChangePasswordFilter;
import com.elexvx.humite.auth.RolePermissionFilter;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.auth.SecurityConfig;
import com.elexvx.humite.auth.SessionLifecycleService;
import com.elexvx.humite.auth.SessionLifetimeFilter;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.sql.SQLException;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@SpringJUnitWebConfig(SecurityAndErrorI18nTest.Config.class)
@ActiveProfiles("api")
class SecurityAndErrorI18nTest {
    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, ApiExceptionHandler.class, HumiteMessages.class,
            RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        UserRepository users() {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            when(users.findByUsername("zh_user")).thenReturn(Optional.of(account("zh_user", UserRole.MEMBER, false, "zh-CN")));
            when(users.findByUsername("en_user")).thenReturn(Optional.of(account("en_user", UserRole.MEMBER, false, "en")));
            when(users.findByUsername("temp_en")).thenReturn(Optional.of(account("temp_en", UserRole.MEMBER, true, "en")));
            when(users.findByUsername("unset_user")).thenReturn(Optional.of(account("unset_user", UserRole.MEMBER, false, null)));
            return users;
        }

        @Bean
        SiteSettingsService siteSettings() {
            var service = mock(SiteSettingsService.class);
            when(service.current()).thenReturn(new SiteSettingsService.Settings(
                    "Humite", "Tag", "Desc", "Keywords", "", false, true, "", "", "", "", "zh-CN"));
            return service;
        }

        @Bean
        SessionLifecycleService sessionLifecycle() {
            var service = mock(SessionLifecycleService.class);
            when(service.status(any())).thenReturn(new SessionLifecycleService.Status(Long.MAX_VALUE, false, 0L));
            return service;
        }

        @Bean
        SessionLifetimeFilter sessionLifetimeFilter(SessionLifecycleService service, SecurityProblemWriter writer) {
            return new SessionLifetimeFilter(service, writer);
        }

        @Bean
        MustChangePasswordFilter mustChangePasswordFilter(UserRepository users, SecurityProblemWriter writer) {
            return new MustChangePasswordFilter(users, writer);
        }

        @Bean
        RolePermissionService permissions() {
            var service = mock(RolePermissionService.class);
            when(service.snapshot(any())).thenReturn(new RolePermissionService.Snapshot(UserRole.MEMBER, 0L, Set.of("roles.manage")));
            return service;
        }

        @Bean
        ProbeController probeController() {
            return new ProbeController();
        }
    }

    @RestController
    static class ProbeController {
        record Input(@NotBlank String text) {}

        @GetMapping("/api/v1/probe/locale")
        String locale() {
            return RequestLocaleResolver.toCanonicalTag(LocaleContextHolder.getLocale());
        }

        @GetMapping("/api/v1/probe/localized-error")
        String localizedError() {
            throw ApiException.localizedBadRequest("BAD_CREDENTIALS", "error.auth.bad_credentials");
        }

        @GetMapping("/api/v1/probe/legacy-error")
        String legacyError() {
            throw ApiException.badRequest("LEGACY_CODE", "Legacy literal detail");
        }

        @PostMapping("/api/v1/probe/validate")
        String validate(@Valid @RequestBody Input input) {
            return input.text();
        }

        @GetMapping("/api/v1/probe/hu001")
        String hu001() {
            throw new org.jooq.exception.DataAccessException("dup", new SQLException("dup", "HU001"));
        }

        @GetMapping("/api/v1/probe/hu002")
        String hu002() {
            throw new org.jooq.exception.DataAccessException("dup", new SQLException("dup", "HU002"));
        }

        @GetMapping("/api/v1/probe/auth-ex")
        String authEx() {
            throw new BadCredentialsException("bad");
        }

        @GetMapping("/api/v1/probe/denied-ex")
        String deniedEx() {
            throw new AccessDeniedException("denied");
        }

        @GetMapping("/api/v1/probe/crash")
        String crash() {
            throw new IllegalStateException("secret");
        }

        @GetMapping("/api/v1/users/admin-only")
        String adminOnly() {
            return "ok";
        }

        @GetMapping("/api/v1/ai/providers")
        String aiProviders() {
            return "ok";
        }

        @GetMapping("/api/v1/probe/param")
        String param(@RequestParam String q) {
            return q;
        }

        @PostMapping("/api/v1/probe/header")
        String header(@RequestHeader("Idempotency-Key") String key) {
            return key;
        }

        @PostMapping(value = "/api/v1/probe/json", consumes = MediaType.APPLICATION_JSON_VALUE)
        String json(@RequestBody Input input) {
            return input.text();
        }

        @GetMapping("/api/v1/probe/not-found")
        String notFound() throws NoResourceFoundException {
            throw new NoResourceFoundException(HttpMethod.GET, "/api/v1/does-not-exist", "api/v1/does-not-exist");
        }

        @PostMapping("/api/v1/probe/too-large")
        String tooLarge() {
            throw new MaxUploadSizeExceededException(1024L);
        }

        @PostMapping("/api/v1/books")
        String createBook() {
            return "ok";
        }

        @PutMapping("/api/v1/auth/preferences")
        String updatePrefs() {
            return "ok";
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    UserRepository users;
    @Autowired
    RolePermissionService permissions;
    @Autowired
    SecurityProblemWriter problemWriter;
    @Autowired
    SessionLifecycleService sessionLifecycle;

    MockMvc mvc;

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.webAppContextSetup(context)
                .addFilters(new RequestTraceFilter())
                .apply(springSecurity())
                .build();
    }

    @Test
    void dispatcherServletDoesNotOverwriteAuthenticatedUserPreferredLocale() throws Exception {
        // User has zh-CN preference while browser sends Accept-Language: en -> FrameworkServlet must preserve zh-CN.
        mvc.perform(get("/api/v1/probe/locale").with(user("zh_user").roles("MEMBER"))
                        .header("Accept-Language", "en-US,en;q=0.9"))
                .andExpect(status().isOk())
                .andExpect(content().string("zh-CN"));

        // User has en preference while browser sends Accept-Language: zh-CN -> preserves en.
        mvc.perform(get("/api/v1/probe/locale").with(user("en_user").roles("MEMBER"))
                        .header("Accept-Language", "zh-CN,zh;q=0.9"))
                .andExpect(status().isOk())
                .andExpect(content().string("en"));
    }

    @Test
    void malformedSemicolonOnlyAcceptLanguageDoesNotCrashSecurityFilterChain() throws Exception {
        var unsetUser = user("unset_user").roles("MEMBER");

        mvc.perform(get("/api/v1/probe/locale").with(unsetUser).header("Accept-Language", ";;;"))
                .andExpect(status().isOk())
                .andExpect(content().string("zh-CN"));

        mvc.perform(get("/api/v1/probe/locale").with(unsetUser).header("Accept-Language", ";"))
                .andExpect(status().isOk())
                .andExpect(content().string("zh-CN"));

        mvc.perform(get("/api/v1/probe/locale").with(unsetUser).header("Accept-Language", "en;q=0.5, ;;;"))
                .andExpect(status().isOk())
                .andExpect(content().string("en"));

        mvc.perform(get("/api/v1/probe/locale").header("Accept-Language", ";;;"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("请先登录。"));

        mvc.perform(get("/api/v1/probe/locale").header("Accept-Language", ";"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("请先登录。"));

        mvc.perform(get("/api/v1/probe/locale").header("Accept-Language", "en;q=0.5, ;;;"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("Please sign in first."));
    }

    @Test
    void apiExceptionHandlerLocalizesAllBranchesInBothZhCnAndEn() throws Exception {
        var zhUser = user("zh_user").roles("MEMBER");
        var enUser = user("en_user").roles("MEMBER");

        mvc.perform(get("/api/v1/probe/localized-error").with(zhUser))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("urn:humite:error:bad_credentials"))
                .andExpect(jsonPath("$.title").value("请求无法完成"))
                .andExpect(jsonPath("$.detail").value("用户名或密码不正确。"))
                .andExpect(jsonPath("$.code").value("BAD_CREDENTIALS"))
                .andExpect(jsonPath("$.traceId").isString());

        mvc.perform(get("/api/v1/probe/localized-error").with(enUser))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("urn:humite:error:bad_credentials"))
                .andExpect(jsonPath("$.title").value("Request could not be completed"))
                .andExpect(jsonPath("$.detail").value("Incorrect username or password."))
                .andExpect(jsonPath("$.code").value("BAD_CREDENTIALS"))
                .andExpect(jsonPath("$.traceId").isString());

        mvc.perform(get("/api/v1/probe/legacy-error").with(enUser))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Request could not be completed"))
                .andExpect(jsonPath("$.detail").value("Legacy literal detail"))
                .andExpect(jsonPath("$.code").value("LEGACY_CODE"));

        mvc.perform(post("/api/v1/probe/validate").with(enUser)
                        .with(org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("urn:humite:error:validation_failed"))
                .andExpect(jsonPath("$.title").value("Validation failed"))
                .andExpect(jsonPath("$.detail").value("Request fields do not meet the required constraints. Please check and try again."))
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        mvc.perform(get("/api/v1/probe/hu001").with(enUser))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("LIST_TITLE_EXISTS"))
                .andExpect(jsonPath("$.detail").value("A booklist with this name already exists. Please choose another name."));

        mvc.perform(get("/api/v1/probe/hu002").with(enUser))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("LIST_TITLE_EXISTS"))
                .andExpect(jsonPath("$.detail").value("A collection with this name already exists. Please choose another name."));

        mvc.perform(get("/api/v1/probe/auth-ex").with(enUser))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.type").value("urn:humite:error:http_401"))
                .andExpect(jsonPath("$.title").value("Authentication required"))
                .andExpect(jsonPath("$.detail").value("You are not signed in or your session has expired."))
                .andExpect(jsonPath("$.code").value("HTTP_401"));

        mvc.perform(get("/api/v1/probe/denied-ex").with(enUser))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.type").value("urn:humite:error:http_403"))
                .andExpect(jsonPath("$.title").value("Access denied"))
                .andExpect(jsonPath("$.detail").value("Your current account does not have permission to perform this action."))
                .andExpect(jsonPath("$.code").value("HTTP_403"));

        mvc.perform(get("/api/v1/probe/crash").with(enUser))
                .andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.type").value("urn:humite:error:internal_error"))
                .andExpect(jsonPath("$.title").value("Server error"))
                .andExpect(jsonPath("$.detail").value("An unexpected server error occurred. Please ask an administrator to check the server logs using the request ID."))
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
    }

    @Test
    void allFiveSecurityFiltersAndHandlersEmitLocalizedUtf8ProblemDetail() throws Exception {
        // 1. SecurityConfig AuthenticationEntryPoint (401) & AccessDeniedHandler (403)
        mvc.perform(get("/api/v1/probe/locale").header("X-Humite-Locale", "en"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentType("application/problem+json;charset=UTF-8"))
                .andExpect(jsonPath("$.type").value("urn:humite:error:auth_required"))
                .andExpect(jsonPath("$.title").value("Authentication required"))
                .andExpect(jsonPath("$.detail").value("Please sign in first."))
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"))
                .andExpect(jsonPath("$.traceId").isString());

        mvc.perform(post("/api/v1/probe/validate").with(user("en_user").roles("MEMBER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"ok\"}"))
                .andExpect(status().isForbidden())
                .andExpect(content().contentType("application/problem+json;charset=UTF-8"))
                .andExpect(jsonPath("$.type").value("urn:humite:error:access_denied"))
                .andExpect(jsonPath("$.title").value("Access denied"))
                .andExpect(jsonPath("$.detail").value("You do not have permission to perform this action, or your security session has expired."))
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));

        // 2. MustChangePasswordFilter (428)
        mvc.perform(get("/api/v1/probe/locale").with(user("temp_en").roles("MEMBER")))
                .andExpect(status().isPreconditionRequired())
                .andExpect(content().contentType("application/problem+json;charset=UTF-8"))
                .andExpect(header().exists("Content-Security-Policy"))
                .andExpect(header().string("X-Frame-Options", "DENY"))
                .andExpect(header().exists("Permissions-Policy"))
                .andExpect(jsonPath("$.type").value("urn:humite:error:password_change_required"))
                .andExpect(jsonPath("$.title").value("Password change required"))
                .andExpect(jsonPath("$.detail").value("A temporary password can only be used for initial sign-in."))
                .andExpect(jsonPath("$.code").value("PASSWORD_CHANGE_REQUIRED"));

        // 3. RolePermissionFilter (401 AUTH_REQUIRED on missing/disabled user, 403 PERMISSION_DENIED)
        mvc.perform(get("/api/v1/ai/providers").with(user("missing_user").roles("MEMBER"))
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentType("application/problem+json;charset=UTF-8"))
                .andExpect(jsonPath("$.type").value("urn:humite:error:auth_required"))
                .andExpect(jsonPath("$.title").value("Authentication required"))
                .andExpect(jsonPath("$.detail").value("Please sign in again."))
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));

        mvc.perform(get("/api/v1/ai/providers").with(user("en_user").roles("MEMBER")))
                .andExpect(status().isForbidden())
                .andExpect(content().contentType("application/problem+json;charset=UTF-8"))
                .andExpect(jsonPath("$.type").value("urn:humite:error:permission_denied"))
                .andExpect(jsonPath("$.title").value("Access denied"))
                .andExpect(jsonPath("$.detail").value("Your current role does not have permission for this feature."))
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // 4. InitializationRequiredFilter (503 SETUP_REQUIRED & SETUP_STATUS_UNAVAILABLE)
        var uninitializedUsers = mock(UserRepository.class);
        when(uninitializedUsers.count()).thenReturn(0L);
        var initFilter = new InitializationRequiredFilter(uninitializedUsers, problemWriter);
        var localeFilter = new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance());

        var initReq = new MockHttpServletRequest("GET", "/api/v1/display-books");
        initReq.addHeader("X-Humite-Locale", "en");
        var initRes = new MockHttpServletResponse();
        localeFilter.doFilter(initReq, initRes, (req, res) -> initFilter.doFilter(req, res, (r1, r2) -> {}));
        assertThat(initRes.getStatus()).isEqualTo(503);
        assertThat(initRes.getContentType()).isEqualTo("application/problem+json;charset=UTF-8");
        assertThat(initRes.getContentAsString())
                .contains("\"type\":\"urn:humite:error:setup_required\"")
                .contains("\"code\":\"SETUP_REQUIRED\"")
                .contains("\"detail\":\"Please complete initial system setup first.\"");

        when(uninitializedUsers.count()).thenThrow(new IllegalStateException("db down"));
        var unavailableReq = new MockHttpServletRequest("GET", "/api/v1/display-books");
        unavailableReq.addHeader("Accept-Language", "zh-CN");
        var unavailableRes = new MockHttpServletResponse();
        localeFilter.doFilter(unavailableReq, unavailableRes, (req, res) -> initFilter.doFilter(req, res, (r1, r2) -> {}));
        assertThat(unavailableRes.getStatus()).isEqualTo(503);
        assertThat(unavailableRes.getContentAsString())
                .contains("\"type\":\"urn:humite:error:setup_status_unavailable\"")
                .contains("\"code\":\"SETUP_STATUS_UNAVAILABLE\"")
                .contains("\"detail\":\"暂时无法确认系统初始化状态。\"");

        // 5. SessionLifetimeFilter (401 SESSION_EXPIRED in both en and zh-CN with UTF-8)
        var expiredLifecycle = mock(SessionLifecycleService.class);
        when(expiredLifecycle.status(any())).thenReturn(new SessionLifecycleService.Status(0L, false, 100L));
        var lifetimeFilter = new SessionLifetimeFilter(expiredLifecycle, problemWriter);

        var expiredEnReq = new MockHttpServletRequest("GET", "/api/v1/books");
        expiredEnReq.addHeader("X-Humite-Locale", "en");
        expiredEnReq.setSession(new MockHttpSession());
        var expiredEnRes = new MockHttpServletResponse();
        localeFilter.doFilter(expiredEnReq, expiredEnRes, (req, res) -> lifetimeFilter.doFilter(req, res, (r1, r2) -> {}));
        assertThat(expiredEnRes.getStatus()).isEqualTo(401);
        assertThat(expiredEnRes.getContentType()).isEqualTo("application/problem+json;charset=UTF-8");
        assertThat(expiredEnRes.getContentAsString())
                .contains("\"type\":\"urn:humite:error:session_expired\"")
                .contains("\"detail\":\"Session expired. Please sign in again.\"");

        var expiredZhReq = new MockHttpServletRequest("GET", "/api/v1/books");
        expiredZhReq.addHeader("X-Humite-Locale", "zh-CN");
        expiredZhReq.setSession(new MockHttpSession());
        var expiredZhRes = new MockHttpServletResponse();
        localeFilter.doFilter(expiredZhReq, expiredZhRes, (req, res) -> lifetimeFilter.doFilter(req, res, (r1, r2) -> {}));
        assertThat(expiredZhRes.getStatus()).isEqualTo(401);
        assertThat(expiredZhRes.getContentType()).isEqualTo("application/problem+json;charset=UTF-8");
        assertThat(expiredZhRes.getContentAsString())
                .contains("\"detail\":\"会话已过期，请重新登录。\"");
    }

    @Test
    void framework4xxResponsesAreLocalizedInZhCnAndEn() throws Exception {
        var zhUser = user("zh_user").roles("MEMBER");
        var enUser = user("en_user").roles("MEMBER");
        HumiteMessages messages = HumiteMessages.defaultInstance();

        mvc.perform(get("/api/v1/probe/param").with(zhUser))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("HTTP_400"))
                .andExpect(jsonPath("$.title").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.title.400")))
                .andExpect(jsonPath("$.detail").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.missing_parameter", "q")));

        mvc.perform(get("/api/v1/probe/param").with(enUser))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("HTTP_400"))
                .andExpect(jsonPath("$.title").value(messages.get(RequestLocaleResolver.EN, "error.http.title.400")))
                .andExpect(jsonPath("$.detail").value(messages.get(RequestLocaleResolver.EN, "error.http.missing_parameter", "q")));

        mvc.perform(post("/api/v1/probe/header").with(zhUser).with(csrf()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("HTTP_400"))
                .andExpect(jsonPath("$.title").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.title.400")))
                .andExpect(jsonPath("$.detail").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.missing_header", "Idempotency-Key")));

        mvc.perform(delete("/api/v1/probe/param").with(zhUser).with(csrf()))
                .andExpect(status().isMethodNotAllowed())
                .andExpect(jsonPath("$.code").value("HTTP_405"))
                .andExpect(jsonPath("$.title").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.title.405")))
                .andExpect(jsonPath("$.detail").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.method_not_supported", "DELETE")));

        mvc.perform(post("/api/v1/probe/json").with(zhUser).with(csrf())
                        .contentType(MediaType.TEXT_PLAIN)
                        .content("plain"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.code").value("HTTP_415"))
                .andExpect(jsonPath("$.title").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.title.415")))
                .andExpect(jsonPath("$.detail").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.media_type_not_supported", "text/plain")));

        mvc.perform(get("/api/v1/probe/not-found").with(zhUser))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("HTTP_404"))
                .andExpect(jsonPath("$.title").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.title.404")))
                .andExpect(jsonPath("$.detail").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.detail.404")));

        mvc.perform(post("/api/v1/probe/too-large").with(zhUser).with(csrf()))
                .andExpect(status().isContentTooLarge())
                .andExpect(jsonPath("$.code").value("HTTP_413"))
                .andExpect(jsonPath("$.title").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.title.413")))
                .andExpect(jsonPath("$.detail").value(messages.get(RequestLocaleResolver.ZH_CN, "error.http.detail.413")));
    }

    @Test
    void expiredSessionTakesPrecedenceOverMustChangePassword() throws Exception {
        when(sessionLifecycle.status(any())).thenReturn(new SessionLifecycleService.Status(0L, false, 100L));
        try {
            var tempEnUser = user("temp_en").roles("MEMBER");

            mvc.perform(post("/api/v1/books")
                            .session(new MockHttpSession())
                            .with(tempEnUser)
                            .with(csrf()))
                    .andExpect(status().isUnauthorized())
                    .andExpect(header().exists("Content-Security-Policy"))
                    .andExpect(header().string("X-Frame-Options", "DENY"))
                    .andExpect(header().exists("Permissions-Policy"))
                    .andExpect(jsonPath("$.code").value("SESSION_EXPIRED"))
                    .andExpect(jsonPath("$.detail").value("Session expired. Please sign in again."));

            mvc.perform(put("/api/v1/auth/preferences")
                            .session(new MockHttpSession())
                            .with(tempEnUser)
                            .with(csrf()))
                    .andExpect(status().isUnauthorized())
                    .andExpect(header().exists("Content-Security-Policy"))
                    .andExpect(header().string("X-Frame-Options", "DENY"))
                    .andExpect(header().exists("Permissions-Policy"))
                    .andExpect(jsonPath("$.code").value("SESSION_EXPIRED"))
                    .andExpect(jsonPath("$.detail").value("Session expired. Please sign in again."));
        } finally {
            when(sessionLifecycle.status(any())).thenReturn(new SessionLifecycleService.Status(Long.MAX_VALUE, false, 0L));
        }
    }

    @Test
    void securityChainFiltersDisableServletAutoRegistration() {
        for (String beanName : new String[] {
                "humiteLocaleFilterRegistration",
                "sessionLifetimeFilterRegistration",
                "mustChangePasswordFilterRegistration"
        }) {
            FilterRegistrationBean<?> registration = context.getBean(beanName, FilterRegistrationBean.class);
            assertThat(registration.isEnabled()).isFalse();
        }
    }

    private static HumiteUser account(String username, UserRole role, boolean mustChangePassword, String preferredLanguage) {
        return new HumiteUser(
                UUID.randomUUID(), username, username, "unused",
                role, UserStatus.ACTIVE, mustChangePassword, null, null, preferredLanguage);
    }
}
