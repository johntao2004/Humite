package com.elexvx.humite.reading;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class ReaderFontServiceI18nTest {
    private static final UUID ADMIN_ID = UUID.fromString("00000000-0000-0000-0000-000000000301");
    private static final Principal ADMIN_PRINCIPAL = () -> "admin";

    @TempDir
    Path tempDir;

    @AfterEach
    void resetLocale() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void controllerAndServiceExceptionsLocalizeInChineseAndEnglish() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        ReaderFontRepository fonts = mock(ReaderFontRepository.class);
        UserRepository users = mock(UserRepository.class);
        HumiteUser admin = new HumiteUser(ADMIN_ID, "admin", "Admin", "hash", UserRole.ADMIN,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(users.findByUsername("admin")).thenReturn(Optional.of(admin));
        AuditService audit = mock(AuditService.class);
        HumiteProperties properties = new HumiteProperties(null, null, null, null, null, null, null, null,
                new HumiteProperties.Fonts(tempDir.toRealPath().toString(), 10L * 1024 * 1024), null, null);
        ReaderFontService service = new ReaderFontService(fonts, users, properties, audit);
        service.prepareStorage();

        MockMvc mvc = MockMvcBuilders.standaloneSetup(new ReaderFontController(service))
                .setControllerAdvice(new ApiExceptionHandler())
                .addFilters(new HumiteLocaleFilter(RequestLocaleResolver.defaultInstance()))
                .build();

        var memberAuth = new TestingAuthenticationToken("member", "", "ROLE_MEMBER");
        mvc.perform(get("/api/v1/reader-fonts?includeDisabled=true")
                        .principal(memberAuth)
                        .header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FONT_ADMIN_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("只有站点所有者和管理员可以查看停用字体。"));

        mvc.perform(get("/api/v1/reader-fonts?includeDisabled=true")
                        .principal(memberAuth)
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("FONT_ADMIN_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("Only site owners and administrators can view disabled fonts."));

        ApiException badFormat = assertThrows(ApiException.class,
                () -> service.create("Bad", "SANS", "font.exe", 1024L, null, ADMIN_PRINCIPAL));
        assertEquals("FONT_FORMAT_UNSUPPORTED", badFormat.code());
        assertEquals("Only WOFF2, WOFF, TTF, and OTF fonts are supported.",
                messages.get(Locale.ENGLISH, badFormat.messageKey(), badFormat.messageArgs()));

        ApiException badSize = assertThrows(ApiException.class,
                () -> service.create("Big", "SANS", "font.woff2", 0L, null, ADMIN_PRINCIPAL));
        assertEquals("FONT_SIZE_LIMIT", badSize.code());
        assertEquals("Font file is empty or exceeds the size limit.",
                messages.get(Locale.ENGLISH, badSize.messageKey(), badSize.messageArgs()));

        ApiException badStatus = assertThrows(ApiException.class,
                () -> service.setStatus(UUID.randomUUID(), "UNKNOWN", ADMIN_PRINCIPAL));
        assertEquals("FONT_STATUS_INVALID", badStatus.code());
        assertEquals("Invalid font status.",
                messages.get(Locale.ENGLISH, badStatus.messageKey(), badStatus.messageArgs()));
    }

    @Test
    void uploadFailurePreservesFailedAuditLogAndEmitsLocalizedFontUploadFailed() throws Exception {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        ReaderFontRepository fonts = mock(ReaderFontRepository.class);
        UserRepository users = mock(UserRepository.class);
        HumiteUser admin = new HumiteUser(ADMIN_ID, "admin", "Admin", "hash", UserRole.ADMIN,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(users.findByUsername("admin")).thenReturn(Optional.of(admin));
        AuditService audit = mock(AuditService.class);
        HumiteProperties properties = new HumiteProperties(null, null, null, null, null, null, null, null,
                new HumiteProperties.Fonts(tempDir.toRealPath().toString(), 10L * 1024 * 1024), null, null);
        ReaderFontService service = new ReaderFontService(fonts, users, properties, audit);
        service.prepareStorage();

        UUID fontId = UUID.randomUUID();
        var pendingFont = new ReaderFontRepository.ReaderFont(
                fontId, "My Font", "My Font", "SANS", "CUSTOM", "DISABLED", "WOFF2", "font/woff2",
                100L, "pending:" + fontId, "staging/" + fontId + ".part", null, null, ADMIN_ID,
                OffsetDateTime.now(), OffsetDateTime.now());
        when(fonts.findById(fontId)).thenReturn(Optional.of(pendingFont));

        byte[] truncatedPayload = new byte[]{'w', 'O', 'F', '2', 0, 1, 2, 3};
        ApiException uploadFailed = assertThrows(ApiException.class,
                () -> service.receive(fontId, -1L, new ByteArrayInputStream(truncatedPayload), ADMIN_PRINCIPAL));

        assertEquals("FONT_UPLOAD_FAILED", uploadFailed.code());
        assertEquals("字体文件不完整",
                messages.get(Locale.SIMPLIFIED_CHINESE, uploadFailed.messageKey(), uploadFailed.messageArgs()));
        assertEquals("Font file is incomplete",
                messages.get(Locale.ENGLISH, uploadFailed.messageKey(), uploadFailed.messageArgs()));
        verify(audit).record(eq(ADMIN_ID), eq("READER_FONT_UPLOADED"), eq("READER_FONT"), eq(fontId.toString()),
                eq("My Font"), eq("staging/" + fontId + ".part"), eq(null), eq(null), eq("FAILED"), eq("{}"));
    }

    @Test
    void internalFamilyNameUsesActiveLocaleAndFallsBackGracefully() throws Exception {
        Path bundledOtf = Path.of("src/main/resources/fonts/cover-sans-sc.otf");
        if (!Files.exists(bundledOtf)) {
            bundledOtf = Path.of("apps/server/src/main/resources/fonts/cover-sans-sc.otf");
        }
        byte[] otfBytes = Files.readAllBytes(bundledOtf);

        ReaderFontRepository fonts = mock(ReaderFontRepository.class);
        UserRepository users = mock(UserRepository.class);
        HumiteUser admin = new HumiteUser(ADMIN_ID, "admin", "Admin", "hash", UserRole.ADMIN,
                UserStatus.ACTIVE, false, OffsetDateTime.now(), null);
        when(users.findByUsername("admin")).thenReturn(Optional.of(admin));
        AuditService audit = mock(AuditService.class);
        HumiteProperties properties = new HumiteProperties(null, null, null, null, null, null, null, null,
                new HumiteProperties.Fonts(tempDir.toRealPath().toString(), 10L * 1024 * 1024), null, null);
        ReaderFontService service = new ReaderFontService(fonts, users, properties, audit);
        service.prepareStorage();

        UUID zhFontId = UUID.randomUUID();
        var pendingOtfZh = new ReaderFontRepository.ReaderFont(
                zhFontId, "Source Han Sans", "FallbackFamily", "SANS", "CUSTOM", "DISABLED", "OTF", "font/otf",
                (long) otfBytes.length, "pending:" + zhFontId, "staging/" + zhFontId + ".part", null, null, ADMIN_ID,
                OffsetDateTime.now(), OffsetDateTime.now());
        when(fonts.findById(zhFontId)).thenReturn(Optional.of(pendingOtfZh));
        when(fonts.findByFingerprint(anyString())).thenReturn(Optional.empty());

        var captorZh = org.mockito.ArgumentCaptor.forClass(String.class);
        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        service.receive(zhFontId, otfBytes.length, new ByteArrayInputStream(otfBytes), ADMIN_PRINCIPAL);
        verify(fonts).received(eq(zhFontId), anyLong(), anyString(), anyString(), captorZh.capture());

        UUID enFontId = UUID.randomUUID();
        var pendingOtfEn = new ReaderFontRepository.ReaderFont(
                enFontId, "Source Han Sans", "FallbackFamily", "SANS", "CUSTOM", "DISABLED", "OTF", "font/otf",
                (long) otfBytes.length, "pending:" + enFontId, "staging/" + enFontId + ".part", null, null, ADMIN_ID,
                OffsetDateTime.now(), OffsetDateTime.now());
        when(fonts.findById(enFontId)).thenReturn(Optional.of(pendingOtfEn));
        var captorEn = org.mockito.ArgumentCaptor.forClass(String.class);
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        service.receive(enFontId, otfBytes.length, new ByteArrayInputStream(otfBytes), ADMIN_PRINCIPAL);
        verify(fonts).received(eq(enFontId), anyLong(), anyString(), anyString(), captorEn.capture());

        assertNotEquals("FallbackFamily", captorZh.getValue());
        assertNotEquals("FallbackFamily", captorEn.getValue());

        // WOFF2 skips AWT font parsing and gracefully falls back to the stored family name.
        UUID woff2Id = UUID.randomUUID();
        byte[] woff2Bytes = new byte[]{'w', 'O', 'F', '2', 0, 1, 2, 3, 4, 5, 6, 7};
        var pendingWoff2 = new ReaderFontRepository.ReaderFont(
                woff2Id, "Woff2 Font", "FallbackWoff2", "SERIF", "CUSTOM", "DISABLED", "WOFF2", "font/woff2",
                (long) woff2Bytes.length, "pending:" + woff2Id, "staging/" + woff2Id + ".part", null, null, ADMIN_ID,
                OffsetDateTime.now(), OffsetDateTime.now());
        when(fonts.findById(woff2Id)).thenReturn(Optional.of(pendingWoff2));
        service.receive(woff2Id, woff2Bytes.length, new ByteArrayInputStream(woff2Bytes), ADMIN_PRINCIPAL);
        verify(fonts).received(eq(woff2Id), anyLong(), anyString(), anyString(), eq("FallbackWoff2"));
    }
}
