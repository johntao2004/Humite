package com.elexvx.humite.catalog;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import java.security.Principal;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
// 集中校验分类管理身份，读取按访客或登录用户切换可见范围。
// Centralizes category management authorization and switches read visibility for guests versus signed-in users.
public class CategoryService {
    private final CategoryRepository categories;
    private final BookRepository books;
    private final UserRepository users;
    private final RolePermissionService permissions;

    public CategoryService(CategoryRepository categories, BookRepository books, UserRepository users) {
        this(categories, books, users, (RolePermissionService) null);
    }

    @Autowired
    public CategoryService(CategoryRepository categories, BookRepository books, UserRepository users,
                           ObjectProvider<RolePermissionService> permissionsProvider) {
        this(categories, books, users, permissionsProvider == null ? null : permissionsProvider.getIfAvailable());
    }

    CategoryService(CategoryRepository categories, BookRepository books, UserRepository users,
                    RolePermissionService permissions) {
        this.categories = categories;
        this.books = books;
        this.users = users;
        this.permissions = permissions;
    }

    public CategoryRepository.CategoryList list(String query, Principal principal) {
        HumiteUser actor = optionalActor(principal);
        return categories.list(query, actor == null, canOrganize(principal, actor));
    }

    public CategoryRepository.CategoryDetail get(UUID id, Principal principal) {
        HumiteUser actor = optionalActor(principal);
        return categories.find(id, actor == null, canOrganize(principal, actor));
    }

    public BrowseBookPage books(UUID id, String query, BookFormat format, BookSort sort, String cursor,
                                int limit, Principal principal) {
        HumiteUser actor = optionalActor(principal);
        categories.find(id, actor == null, canOrganize(principal, actor));
        return categories.books(id, query, format, sort, cursor, limit, actor == null);
    }

    @Transactional
    public CategoryRepository.CategoryDetail create(String name, String description, Principal principal) {
        HumiteUser actor = manager(principal);
        return categories.create(cleanName(name), cleanDescription(description), actor.id());
    }

    @Transactional
    public CategoryRepository.CategoryDetail update(UUID id, String name, String description, Principal principal) {
        manager(principal);
        return categories.update(id, cleanName(name), cleanDescription(description));
    }

    @Transactional
    public void delete(UUID id, Principal principal) {
        manager(principal);
        categories.delete(id);
    }

    @Transactional
    public CategoryRepository.CategoryList reorder(List<UUID> ids, Principal principal) {
        manager(principal);
        return categories.reorder(ids);
    }

    public CategoryRepository.CategoryList categoriesForBook(UUID bookId, Principal principal) {
        HumiteUser actor = requiredActor(principal);
        if (!books.exists(bookId)) throw ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found");
        return categories.assignedToBook(bookId, canOrganize(principal, actor));
    }

    @Transactional
    public CategoryRepository.CategoryList replaceBookCategories(UUID bookId, List<UUID> categoryIds, Principal principal) {
        HumiteUser actor = manager(principal);
        if (!books.exists(bookId)) throw ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found");
        return categories.replaceBookCategories(bookId, categoryIds, actor.id());
    }

    private boolean canOrganize(Principal principal, HumiteUser actor) {
        if (actor == null) return false;
        return permissions != null ? permissions.snapshot(principal).grants().contains("library.organize") : actor.canManageFiles();
    }

    private HumiteUser manager(Principal principal) {
        HumiteUser actor = requiredActor(principal);
        if (permissions != null) {
            permissions.require(principal, "library.organize");
        } else if (!actor.canManageFiles()) {
            throw ApiException.localizedForbidden("CATEGORY_MANAGEMENT_FORBIDDEN", "error.category.management_forbidden");
        }
        return actor;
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

    private String cleanName(String value) {
        String name = value == null ? "" : value.strip();
        if (name.isEmpty()) {
            throw ApiException.localizedBadRequest("CATEGORY_NAME_REQUIRED", "error.category.name_required");
        }
        return name;
    }

    private String cleanDescription(String value) {
        if (value == null || value.isBlank()) return null;
        return value.strip();
    }
}
