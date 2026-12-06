package com.elexvx.humite.catalog;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.common.ApiException;
import java.security.Principal;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class BookStatusService {
    private final DSLContext dsl;
    private final BookRepository books;
    private final DisplayCatalogService display;
    private final RolePermissionService permissions;

    public BookStatusService(DSLContext dsl, BookRepository books, DisplayCatalogService display,
                             RolePermissionService permissions) {
        this.dsl = dsl;
        this.books = books;
        this.display = display;
        this.permissions = permissions;
    }

    public BookUserState findUserState(Principal principal, UUID bookId) {
        if (principal == null || bookId == null) return new BookUserState(false, false);
        UUID userId = permissions.actor(principal).id();
        return findUserState(userId, bookId);
    }

    public BookUserState findUserState(UUID userId, UUID bookId) {
        if (userId == null || bookId == null) return new BookUserState(false, false);
        return dsl.fetchOptional(
                        "select is_read, archived from user_book_states where user_id = ? and book_id = ?",
                        userId, bookId)
                .map(record -> new BookUserState(
                        Boolean.TRUE.equals(record.get("is_read", Boolean.class)),
                        Boolean.TRUE.equals(record.get("archived", Boolean.class))))
                .orElse(new BookUserState(false, false));
    }

    @Transactional
    public BookStatusResponse updateStatus(UUID bookId, BookStatusRequest input, Principal principal) {
        permissions.require(principal, "library.view");
        UUID userId = permissions.actor(principal).id();
        if (!books.exists(bookId)) {
            throw ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found");
        }
        if (input != null && input.publiclyVisible() != null) {
            permissions.require(principal, "library.edit");
            display.setVisibility(bookId, input.publiclyVisible(), principal);
        }
        if (input != null && (input.isRead() != null || input.archived() != null)) {
            dsl.execute("""
                    insert into user_book_states(user_id, book_id, is_read, archived, updated_at)
                    values (?, ?, coalesce(?::boolean, false), coalesce(?::boolean, false), now())
                    on conflict (user_id, book_id) do update
                      set is_read = coalesce(?::boolean, user_book_states.is_read),
                          archived = coalesce(?::boolean, user_book_states.archived),
                          updated_at = now()
                    """, userId, bookId, input.isRead(), input.archived(), input.isRead(), input.archived());
        }
        BookUserState state = findUserState(userId, bookId);
        boolean publiclyVisible = display.isPublic(bookId);
        return new BookStatusResponse(bookId, state.isRead(), state.archived(), publiclyVisible);
    }

    public record BookUserState(boolean isRead, boolean archived) {}
    public record BookStatusRequest(Boolean isRead, Boolean archived, Boolean publiclyVisible) {}
    public record BookStatusResponse(UUID bookId, boolean isRead, boolean archived, boolean publiclyVisible) {}
}
