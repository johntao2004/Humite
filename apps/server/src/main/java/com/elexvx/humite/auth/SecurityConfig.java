package com.elexvx.humite.auth;

import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.common.SecurityProblemWriter;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.config.annotation.authentication.configuration.AuthenticationConfiguration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfFilter;
import org.springframework.security.web.header.HeaderWriter;
import org.springframework.security.web.header.HeaderWriterFilter;
import org.springframework.security.web.header.writers.ContentSecurityPolicyHeaderWriter;
import org.springframework.security.web.header.writers.DelegatingRequestMatcherHeaderWriter;
import org.springframework.security.web.header.writers.StaticHeadersWriter;
import org.springframework.security.web.header.writers.frameoptions.XFrameOptionsHeaderWriter;
import org.springframework.security.web.util.matcher.NegatedRequestMatcher;
import tools.jackson.databind.ObjectMapper;

// 统一配置会话、CSRF 与请求级权限；细粒度限制仍由方法和服务执行。
// Configures sessions, CSRF and request authorization; methods and services enforce finer restrictions.
@Configuration
@Profile("api")
@EnableMethodSecurity
public class SecurityConfig {
    @Bean
    SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            HttpSessionSecurityContextRepository repository,
            MustChangePasswordFilter mustChangePasswordFilter,
            SessionLifetimeFilter sessionLifetimeFilter,
            UserRepository users,
            RolePermissionService permissions,
            ObjectProvider<HumiteLocaleFilter> localeFilterProvider,
            ObjectProvider<SiteSettingsService> siteSettingsProvider,
            ObjectProvider<SecurityProblemWriter> problemWriterProvider,
            ObjectProvider<HumiteMessages> messagesProvider,
            ObjectProvider<ObjectMapper> jsonProvider) throws Exception {
        // SPA 从可读 Cookie 取得 CSRF 值；会话 Cookie 不由此处管理。
        // The SPA reads the CSRF cookie; this setting does not control the session cookie.
        var csrf = CookieCsrfTokenRepository.withHttpOnlyFalse();
        csrf.setCookieName("XSRF-TOKEN");
        csrf.setHeaderName("X-XSRF-TOKEN");
        csrf.setCookiePath("/");

        HumiteLocaleFilter localeFilter = localeFilterProvider.getIfAvailable(
                () -> new HumiteLocaleFilter(new RequestLocaleResolver(users, siteSettingsProvider.getIfAvailable())));
        SecurityProblemWriter problemWriter = problemWriterProvider.getIfAvailable(
                () -> new SecurityProblemWriter(
                        messagesProvider.getIfAvailable(HumiteMessages::defaultInstance),
                        jsonProvider.getIfAvailable(ObjectMapper::new)));

        return http
                .csrf(configurer -> configurer.csrfTokenRepository(csrf).spa())
                .securityContext(context -> context.securityContextRepository(repository).requireExplicitSave(true))
                .sessionManagement(session -> session.sessionFixation(fixation -> fixation.migrateSession()))
                // 页面壳允许加载不代表 API 公开；文章 API 由服务端认证保护，页面由前端登录门禁保护。
                // Article APIs require server-side authentication even when their SPA shell loads publicly.
                .authorizeHttpRequests(requests -> requests
                        .requestMatchers("/", "/index.html", "/login", "/recover", "/forgot-password", "/register", "/setup", "/change-password", "/library", "/library/**", "/categories", "/categories/**",
                                "/booklists", "/booklists/**", "/discover", "/discover/**", "/settings", "/settings/display-books", "/display-books", "/recycle-bin",
                                "/articles", "/articles/**", "/article-collections", "/article-collections/**", "/vault", "/profile", "/annotations", "/annotations/**", "/search", "/virtual-library", "/knowledge-graph", "/reader/**", "/admin/**", "/assets/**", "/covers/**", "/fonts/**", "/favicon.ico", "/manifest.webmanifest").permitAll()
                        .requestMatchers("/api/v1/auth/password-policy", "/api/v1/auth/csrf", "/api/v1/auth/login", "/api/v1/auth/register", "/api/v1/auth/registration-status", "/api/v1/auth/setup", "/api/v1/auth/setup-status", "/actuator/health/**").permitAll()
                        .requestMatchers(
                                "/api/v1/auth/recovery/options",
                                "/api/v1/auth/recovery/request",
                                "/api/v1/auth/recovery/verify",
                                "/api/v1/auth/recovery/reset",
                                "/api/v1/auth/recovery/two-factor/reset").permitAll()
                        .requestMatchers(
                                HttpMethod.POST,
                                "/api/v1/auth/login/two-factor/verify",
                                "/api/v1/auth/login/two-factor/enrollment",
                                "/api/v1/auth/login/two-factor/confirm",
                                "/api/v1/auth/login/two-factor/cancel").permitAll()
                        .requestMatchers(HttpMethod.HEAD, "/robots.txt").permitAll()
                        .requestMatchers(HttpMethod.GET, "/robots.txt", "/api/v1/site-settings", "/api/v1/site-settings/robots.txt").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/auth/permissions").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/display-books", "/api/v1/display-books/**").permitAll()
                        .requestMatchers(HttpMethod.HEAD, "/api/v1/display-books/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/categories", "/api/v1/categories/**").permitAll()
                        .requestMatchers(HttpMethod.GET, "/api/v1/booklists", "/api/v1/booklists/**").permitAll()
                        .requestMatchers(HttpMethod.GET,
                                "/api/v1/articles",
                                "/api/v1/articles/{id:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}}",
                                "/api/v1/articles/assets/*",
                                "/api/v1/knowledge",
                                "/api/v1/reader-fonts",
                                "/api/v1/reader-fonts/*/content").permitAll()
                        .requestMatchers(HttpMethod.HEAD,
                                "/api/v1/articles",
                                "/api/v1/articles/{id:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}}",
                                "/api/v1/articles/assets/*").permitAll()
                        .requestMatchers(HttpMethod.POST, "/api/v1/display-books/**").authenticated()
                        .requestMatchers(HttpMethod.PUT, "/api/v1/display-books/**").authenticated()
                        .requestMatchers(HttpMethod.DELETE, "/api/v1/display-books/**").authenticated()
                        .requestMatchers(HttpMethod.GET, "/api/v1/library-roots").authenticated()
                        .requestMatchers("/api/v1/users/**", "/api/v1/file-operations/**", "/api/v1/recycle-bin/**", "/api/v1/library-roots/**", "/api/v1/system-updates/**").authenticated()
                        .requestMatchers("/actuator/**").hasRole("OWNER")
                        .anyRequest().authenticated())
                .headers(headers -> {
                    // Disable Spring's unconditional default writer; the conditional writers below
                    // keep DENY on every document except the same-origin scene frame.
                    headers.frameOptions(frame -> frame.disable());
                    securityHeaderWriters().forEach(headers::addHeaderWriter);
                })
                .exceptionHandling(errors -> errors
                        .accessDeniedHandler((request, response, exception) -> problemWriter.write(
                                response,
                                HttpStatus.FORBIDDEN,
                                "ACCESS_DENIED",
                                "error.title.forbidden",
                                "error.security.access_denied"))
                        .authenticationEntryPoint((request, response, exception) -> problemWriter.write(
                                response,
                                HttpStatus.UNAUTHORIZED,
                                "AUTH_REQUIRED",
                                "error.title.unauthorized",
                                "error.security.auth_required")))
                .requestCache(cache -> cache.disable())
                .formLogin(login -> login.disable())
                .httpBasic(basic -> basic.disable())
                .logout(logout -> logout.disable())
                .addFilterAfter(localeFilter, SecurityContextHolderFilter.class)
                .addFilterAfter(sessionLifetimeFilter, HeaderWriterFilter.class)
                .addFilterBefore(mustChangePasswordFilter, CsrfFilter.class)
                .addFilterBefore(new InitializationRequiredFilter(users, problemWriter), AuthorizationFilter.class)
                .addFilterBefore(new RolePermissionFilter(users, permissions, problemWriter), AuthorizationFilter.class)
                .build();
    }

    @Bean
    FilterRegistrationBean<HumiteLocaleFilter> humiteLocaleFilterRegistration(
            ObjectProvider<HumiteLocaleFilter> localeFilterProvider) {
        HumiteLocaleFilter filter = localeFilterProvider.getIfAvailable();
        if (filter == null) {
            return null;
        }
        var registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    FilterRegistrationBean<SessionLifetimeFilter> sessionLifetimeFilterRegistration(SessionLifetimeFilter filter) {
        var registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    FilterRegistrationBean<MustChangePasswordFilter> mustChangePasswordFilterRegistration(
            MustChangePasswordFilter filter) {
        var registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    static List<HeaderWriter> securityHeaderWriters() {
        var mingLibraryScene = (org.springframework.security.web.util.matcher.RequestMatcher)
                request -> request.getRequestURI().equals("/assets/ming-library/index.html");
        String defaultCsp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";
        String sceneCsp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'";
        return List.of(
                new DelegatingRequestMatcherHeaderWriter(new NegatedRequestMatcher(mingLibraryScene), new ContentSecurityPolicyHeaderWriter(defaultCsp)),
                new DelegatingRequestMatcherHeaderWriter(mingLibraryScene, new ContentSecurityPolicyHeaderWriter(sceneCsp)),
                new DelegatingRequestMatcherHeaderWriter(new NegatedRequestMatcher(mingLibraryScene), new XFrameOptionsHeaderWriter(XFrameOptionsHeaderWriter.XFrameOptionsMode.DENY)),
                new DelegatingRequestMatcherHeaderWriter(mingLibraryScene, new XFrameOptionsHeaderWriter(XFrameOptionsHeaderWriter.XFrameOptionsMode.SAMEORIGIN)),
                new StaticHeadersWriter("Permissions-Policy", "camera=(), microphone=(), geolocation=()"));
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();
    }

    @Bean
    AuthenticationManager authenticationManager(AuthenticationConfiguration configuration) throws Exception {
        return configuration.getAuthenticationManager();
    }

    @Bean
    HttpSessionSecurityContextRepository securityContextRepository() {
        return new HttpSessionSecurityContextRepository();
    }
}
