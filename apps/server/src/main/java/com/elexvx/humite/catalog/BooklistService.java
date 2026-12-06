package com.elexvx.humite.catalog;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import java.security.Principal;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

// 区分可见性与可编辑性，并把成员变化交给带 revision 的仓储操作。
// Separates visibility from edit permission and delegates membership changes to revision-checked repository operations.
@Service
public class BooklistService {
    private final BooklistRepository booklists;
    private final BookRepository books;
    private final UserRepository users;
    private final HumiteMessages messages;
    private final RolePermissionService permissions;

    public BooklistService(BooklistRepository booklists, BookRepository books, UserRepository users) {
        this(booklists, books, users, (HumiteMessages) null, null);
    }

    @Autowired
    public BooklistService(BooklistRepository booklists, BookRepository books, UserRepository users,
                           ObjectProvider<HumiteMessages> messagesProvider,
                           ObjectProvider<RolePermissionService> permissionsProvider) {
        this(booklists, books, users,
                messagesProvider == null ? null : messagesProvider.getIfAvailable(),
                permissionsProvider == null ? null : permissionsProvider.getIfAvailable());
    }

    BooklistService(BooklistRepository booklists, BookRepository books, UserRepository users, HumiteMessages messages) {
        this(booklists, books, users, messages, null);
    }

    BooklistService(BooklistRepository booklists, BookRepository books, UserRepository users,
                    HumiteMessages messages, RolePermissionService permissions) {
        this.booklists = booklists;
        this.books = books;
        this.users = users;
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
        this.permissions = permissions;
    }

    private boolean canManageOfficial(Principal principal, HumiteUser actor) {
        if (actor == null) return false;
        return actor.canManageFiles()
                || (permissions != null && permissions.snapshot(principal).grants().contains("library.edit"));
    }

    public BooklistRepository.BooklistList list(String query, Principal principal) {
        HumiteUser actor = optionalActor(principal);
        return booklists.listVisible(query, actor == null ? null : actor.id(), actor != null,
                canManageOfficial(principal, actor));
    }

    public BooklistRepository.BooklistDetail get(UUID id, Principal principal) {
        HumiteUser actor = optionalActor(principal);
        BooklistRepository.RawBooklist raw = visible(id, actor);
        return booklists.detail(raw, actor == null ? null : actor.id(), canManageOfficial(principal, actor), actor == null);
    }

    public BrowseBookPage books(UUID id, String query, BookFormat format, String cursor, int limit, Principal principal) {
        HumiteUser actor = optionalActor(principal);
        visible(id, actor);
        return booklists.books(id, query, format, cursor, limit, actor == null);
    }

    @Transactional
    public BooklistRepository.BooklistDetail create(BooklistKind kind, BooklistVisibility visibility,
                                                    String title, String description, Principal principal) {
        HumiteUser actor = requiredActor(principal);
        boolean manageOfficial = canManageOfficial(principal, actor);
        if (kind == BooklistKind.OFFICIAL && !manageOfficial) {
            throw ApiException.localizedForbidden("OFFICIAL_BOOKLIST_FORBIDDEN", "error.booklist.official_forbidden");
        }
        BooklistRepository.RawBooklist raw = booklists.create(actor.id(), kind, visibility,
                cleanTitle(title), cleanDescription(description));
        return booklists.detail(raw, actor.id(), manageOfficial, false);
    }

    @Transactional
    public BooklistRepository.BooklistDetail update(UUID id, String title, String description,
                                                    BooklistVisibility visibility, long revision,
                                                    Principal principal) {
        HumiteUser actor = requiredActor(principal);
        BooklistRepository.RawBooklist current = editable(id, actor, principal);
        if (visibility == BooklistVisibility.PUBLIC) ensurePublic(booklists.nonPublicBookTitles(id));
        BooklistRepository.RawBooklist updated = booklists.update(current.id(), cleanTitle(title),
                cleanDescription(description), visibility, revision);
        return booklists.detail(updated, actor.id(), canManageOfficial(principal, actor), false);
    }

    @Transactional
    public void delete(UUID id, long revision, Principal principal) {
        HumiteUser actor = requiredActor(principal);
        editable(id, actor, principal);
        booklists.delete(id, revision);
    }

    @Transactional
    public BooklistRepository.BooklistDetail addBooks(UUID id, List<UUID> bookIds, long revision, Principal principal) {
        HumiteUser actor = requiredActor(principal);
        BooklistRepository.RawBooklist current = editable(id, actor, principal);
        List<UUID> distinct = bookIds.stream().distinct().toList();
        if (distinct.size() != bookIds.size()) {
            throw ApiException.localizedConflict("DUPLICATE_BOOKLIST_BOOK", "error.booklist.duplicate_book");
        }
        if (!books.allExist(distinct)) {
            throw ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.booklist.books_missing");
        }
        if (current.visibility() == BooklistVisibility.PUBLIC) {
            ensurePublic(booklists.nonPublicBookTitles(distinct));
        }
        BooklistRepository.RawBooklist updated = booklists.addBooks(id, distinct, revision);
        return booklists.detail(updated, actor.id(), canManageOfficial(principal, actor), false);
    }

    @Transactional
    public BooklistRepository.BooklistDetail removeBook(UUID id, UUID bookId, long revision, Principal principal) {
        HumiteUser actor = requiredActor(principal);
        editable(id, actor, principal);
        BooklistRepository.RawBooklist updated = booklists.removeBook(id, bookId, revision);
        return booklists.detail(updated, actor.id(), canManageOfficial(principal, actor), false);
    }

    @Transactional
    public BooklistRepository.BooklistDetail reorder(UUID id, List<UUID> bookIds, long revision, Principal principal) {
        HumiteUser actor = requiredActor(principal);
        editable(id, actor, principal);
        BooklistRepository.RawBooklist updated = booklists.reorder(id, bookIds, revision);
        return booklists.detail(updated, actor.id(), canManageOfficial(principal, actor), false);
    }

    private BooklistRepository.RawBooklist visible(UUID id, HumiteUser actor) {
        BooklistRepository.RawBooklist raw = booklists.findRaw(id);
        boolean visible = actor == null
                ? raw.visibility() == BooklistVisibility.PUBLIC
                : raw.ownerId().equals(actor.id())
                    || raw.visibility() == BooklistVisibility.MEMBERS
                    || raw.visibility() == BooklistVisibility.PUBLIC;
        if (!visible) throw ApiException.localizedNotFound("BOOKLIST_NOT_FOUND", "error.booklist.not_found");
        return raw;
    }

    private BooklistRepository.RawBooklist editable(UUID id, HumiteUser actor, Principal principal) {
        BooklistRepository.RawBooklist raw = booklists.findRaw(id);
        boolean editable = raw.visibility() == BooklistVisibility.PRIVATE && !raw.ownerId().equals(actor.id())
                ? false
                : raw.kind() == BooklistKind.OFFICIAL
                    ? canManageOfficial(principal, actor)
                    : raw.ownerId().equals(actor.id());
        if (!editable) throw ApiException.localizedForbidden("BOOKLIST_EDIT_FORBIDDEN", "error.booklist.edit_forbidden");
        return raw;
    }

    private HumiteUser requiredActor(Principal principal) {
        HumiteUser actor = optionalActor(principal);
        if (actor == null) throw ApiException.localizedForbidden("AUTH_REQUIRED", "error.security.auth_required");
        return actor;
    }

    private HumiteUser optionalActor(Principal principal) {
        if (principal == null) return null;
        return users.findByUsername(principal.getName()).orElse(null);
    }

    private void ensurePublic(List<String> nonPublicTitles) {
        if (nonPublicTitles.isEmpty()) return;
        String separator = messages.get("catalog.list_separator");
        String sample = String.join(separator, nonPublicTitles.stream().limit(5).toList());
        if (nonPublicTitles.size() > 5) {
            throw ApiException.localizedConflict("BOOKLIST_PUBLIC_BOOKS_REQUIRED",
                    "error.booklist.public_books_required_more", sample, String.valueOf(nonPublicTitles.size()));
        }
        throw ApiException.localizedConflict("BOOKLIST_PUBLIC_BOOKS_REQUIRED",
                "error.booklist.public_books_required", sample);
    }

    private String cleanTitle(String value) {
        String title = value == null ? "" : value.strip();
        if (title.isEmpty()) {
            throw ApiException.localizedBadRequest("BOOKLIST_TITLE_REQUIRED", "error.booklist.title_required");
        }
        return title;
    }

    private String cleanDescription(String value) {
        if (value == null || value.isBlank()) return null;
        return value.strip();
    }
}
