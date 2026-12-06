package com.elexvx.humite.catalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.auth.ApiPermissionPolicy;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookStatusService.BookStatusRequest;
import com.elexvx.humite.catalog.BookStatusService.BookStatusResponse;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(BookStatusControllerTest.Config.class)
@ActiveProfiles("api")
class BookStatusControllerTest {
    private static final UUID BOOK_ID = UUID.fromString("3b27e2aa-1d15-4d47-a329-2678a7d91d20");

    @Configuration
    @EnableWebMvc
    @EnableWebSecurity
    @EnableMethodSecurity
    @Import({BookStatusController.class, ApiExceptionHandler.class})
    static class Config {
        @Bean
        SecurityFilterChain testSecurityFilterChain(HttpSecurity http) throws Exception {
            return http.authorizeHttpRequests(requests -> requests.anyRequest().authenticated())
                    .exceptionHandling(errors -> errors.authenticationEntryPoint(
                            (request, response, exception) -> response.setStatus(401)))
                    .build();
        }

        @Bean
        BookStatusService statusService() {
            return mock(BookStatusService.class);
        }
    }

    @Autowired WebApplicationContext context;
    @Autowired BookStatusService statusService;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void policyGrantsLibraryViewToStatusEndpoint() {
        assertThat(ApiPermissionPolicy.required("PATCH", "/api/v1/books/" + BOOK_ID + "/status"))
                .isEqualTo(Set.of("library.view"));
    }

    @Test
    void anonymousUserIsRejectedWith401() throws Exception {
        mvc.perform(patch("/api/v1/books/{id}/status", BOOK_ID)
                        .with(csrf())
                        .contentType("application/json")
                        .content("{\"isRead\":true}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void memberCanToggleReadAndArchivedIndependently() throws Exception {
        when(statusService.updateStatus(eq(BOOK_ID), eq(new BookStatusRequest(true, true, null)), any()))
                .thenReturn(new BookStatusResponse(BOOK_ID, true, true, false));

        mvc.perform(patch("/api/v1/books/{id}/status", BOOK_ID)
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .contentType("application/json")
                        .content("{\"isRead\":true,\"archived\":true}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bookId").value(BOOK_ID.toString()))
                .andExpect(jsonPath("$.isRead").value(true))
                .andExpect(jsonPath("$.archived").value(true))
                .andExpect(jsonPath("$.publiclyVisible").value(false));
    }

    @Test
    void serviceEnforcesLibraryEditForPublicVisibilityAndAllowsIndependentStateForMember() {
        DSLContext dsl = mock(DSLContext.class);
        BookRepository books = mock(BookRepository.class);
        DisplayCatalogService display = mock(DisplayCatalogService.class);
        RolePermissionService permissions = mock(RolePermissionService.class);
        UUID userId = UUID.randomUUID();
        Principal member = () -> "member";
        when(permissions.actor(member)).thenReturn(new HumiteUser(
                userId, "member", "Member", "hash", UserRole.MEMBER, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null));
        when(books.exists(BOOK_ID)).thenReturn(true);

        Record row = mock(Record.class);
        when(row.get("is_read", Boolean.class)).thenReturn(true);
        when(row.get("archived", Boolean.class)).thenReturn(false);
        when(dsl.fetchOptional(anyString(), eq(userId), eq(BOOK_ID))).thenReturn(Optional.of(row));
        when(display.isPublic(BOOK_ID)).thenReturn(false);

        var service = new BookStatusService(dsl, books, display, permissions);
        BookStatusResponse res = service.updateStatus(BOOK_ID, new BookStatusRequest(true, null, null), member);
        assertThat(res.isRead()).isTrue();
        assertThat(res.archived()).isFalse();
        assertThat(res.publiclyVisible()).isFalse();
        verify(permissions).require(member, "library.view");
        verify(permissions, never()).require(member, "library.edit");
        verify(dsl).execute(anyString(), eq(userId), eq(BOOK_ID), eq(true), eq((Boolean) null),
                eq(true), eq((Boolean) null));

        doThrow(ApiException.forbidden("PERMISSION_DENIED", "Forbidden"))
                .when(permissions).require(member, "library.edit");
        assertThatThrownBy(() -> service.updateStatus(BOOK_ID, new BookStatusRequest(null, null, true), member))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("PERMISSION_DENIED"));
        verify(display, never()).setVisibility(any(), any(Boolean.class), any());
    }

    @Test
    void serviceUpdatesAllThreeFlagsForEditorAndThrows404WhenMissing() {
        DSLContext dsl = mock(DSLContext.class);
        BookRepository books = mock(BookRepository.class);
        DisplayCatalogService display = mock(DisplayCatalogService.class);
        RolePermissionService permissions = mock(RolePermissionService.class);
        UUID ownerId = UUID.randomUUID();
        Principal owner = () -> "owner";
        when(permissions.actor(owner)).thenReturn(new HumiteUser(
                ownerId, "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null));

        var service = new BookStatusService(dsl, books, display, permissions);
        when(books.exists(BOOK_ID)).thenReturn(false);
        assertThatThrownBy(() -> service.updateStatus(BOOK_ID, new BookStatusRequest(true, true, true), owner))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("BOOK_NOT_FOUND"));

        when(books.exists(BOOK_ID)).thenReturn(true);
        Record row = mock(Record.class);
        when(row.get("is_read", Boolean.class)).thenReturn(true);
        when(row.get("archived", Boolean.class)).thenReturn(true);
        when(dsl.fetchOptional(anyString(), eq(ownerId), eq(BOOK_ID))).thenReturn(Optional.of(row));
        when(display.isPublic(BOOK_ID)).thenReturn(true);

        BookStatusResponse res = service.updateStatus(BOOK_ID, new BookStatusRequest(true, true, true), owner);
        assertThat(res).isEqualTo(new BookStatusResponse(BOOK_ID, true, true, true));
        verify(permissions).require(owner, "library.edit");
        verify(display).setVisibility(BOOK_ID, true, owner);
    }

    @Test
    void serviceSupportsAllEightCombinationsWithoutClobberingOtherFlags() {
        DSLContext dsl = mock(DSLContext.class);
        BookRepository books = mock(BookRepository.class);
        DisplayCatalogService display = mock(DisplayCatalogService.class);
        RolePermissionService permissions = mock(RolePermissionService.class);
        UUID ownerId = UUID.randomUUID();
        Principal owner = () -> "owner";
        when(permissions.actor(owner)).thenReturn(new HumiteUser(
                ownerId, "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE,
                false, OffsetDateTime.now(), null));
        when(books.exists(BOOK_ID)).thenReturn(true);

        boolean[] state = new boolean[]{false, false, false};
        when(dsl.execute(anyString(), eq(ownerId), eq(BOOK_ID), any(), any(), any(), any())).thenAnswer(invocation -> {
            Boolean isRead = invocation.getArgument(3, Boolean.class);
            Boolean archived = invocation.getArgument(4, Boolean.class);
            if (isRead != null) state[0] = isRead;
            if (archived != null) state[1] = archived;
            return 1;
        });
        org.mockito.Mockito.doAnswer(invocation -> {
            state[2] = invocation.getArgument(1, Boolean.class);
            return null;
        }).when(display).setVisibility(eq(BOOK_ID), any(Boolean.class), eq(owner));
        when(dsl.fetchOptional(anyString(), eq(ownerId), eq(BOOK_ID))).thenAnswer(invocation -> {
            Record r = mock(Record.class);
            when(r.get("is_read", Boolean.class)).thenReturn(state[0]);
            when(r.get("archived", Boolean.class)).thenReturn(state[1]);
            return Optional.of(r);
        });
        when(display.isPublic(BOOK_ID)).thenAnswer(invocation -> state[2]);

        var service = new BookStatusService(dsl, books, display, permissions);
        for (boolean r : new boolean[]{false, true}) {
            for (boolean a : new boolean[]{false, true}) {
                for (boolean p : new boolean[]{false, true}) {
                    BookStatusResponse afterRead = service.updateStatus(BOOK_ID, new BookStatusRequest(r, null, null), owner);
                    BookStatusResponse afterArchived = service.updateStatus(BOOK_ID, new BookStatusRequest(null, a, null), owner);
                    BookStatusResponse afterPublic = service.updateStatus(BOOK_ID, new BookStatusRequest(null, null, p), owner);
                    assertThat(afterRead.isRead()).isEqualTo(r);
                    assertThat(afterArchived.archived()).isEqualTo(a);
                    assertThat(afterPublic).isEqualTo(new BookStatusResponse(BOOK_ID, r, a, p));
                }
            }
        }
    }
}
