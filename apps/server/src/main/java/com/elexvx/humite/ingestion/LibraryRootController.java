package com.elexvx.humite.ingestion;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.filemanagement.ContentStorageService;
import java.security.Principal;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/library-roots")
// 展示配置书库及能力检查；保留旧登记端点以返回明确的功能关闭提示。
public class LibraryRootController {
    private final LibraryRootRepository roots;
    private final LibraryRootRegistrationService registration;
    private final LibraryRootCapabilityService capabilities;
    private final ContentStorageService content;
    private final RolePermissionService permissions;

    public LibraryRootController(LibraryRootRepository roots, LibraryRootRegistrationService registration,
                                 LibraryRootCapabilityService capabilities, ContentStorageService content) {
        this(roots, registration, capabilities, content, (RolePermissionService) null);
    }

    @Autowired
    public LibraryRootController(LibraryRootRepository roots, LibraryRootRegistrationService registration,
                                 LibraryRootCapabilityService capabilities, ContentStorageService content,
                                 ObjectProvider<RolePermissionService> permissions) {
        this(roots, registration, capabilities, content,
                permissions == null ? null : permissions.getIfAvailable());
    }

    private LibraryRootController(LibraryRootRepository roots, LibraryRootRegistrationService registration,
                                  LibraryRootCapabilityService capabilities, ContentStorageService content,
                                  RolePermissionService permissions) {
        this.roots = roots;
        this.registration = registration;
        this.capabilities = capabilities;
        this.content = content;
        this.permissions = permissions;
    }

    @GetMapping("/content-storage")
    @PreAuthorize("isAuthenticated()")
    public List<ContentStorageService.Snapshot> contentStorage(Principal principal) {
        if (permissions != null) permissions.require(principal, "settings.roots.view");
        return content.snapshots();
    }

    @GetMapping
    @PreAuthorize("isAuthenticated()")
    RootList list(Authentication authentication) {
        boolean includePaths = permissions != null && authentication != null
                ? permissions.snapshot(authentication).grants().contains("settings.roots.view")
                : authentication == null || authentication.getAuthorities().stream()
                        .anyMatch(authority -> "ROLE_OWNER".equals(authority.getAuthority())
                                || "ROLE_ADMIN".equals(authority.getAuthority()));
        List<LibraryRoot> items = roots.findAll();
        if (includePaths) return new RootList(items);
        return new RootList(items.stream()
                .map(root -> new LibraryRoot(
                        root.id(), root.name(), "", null, root.status(),
                        root.canRead(), root.canWrite(), root.canAtomicMove(), root.canStage(),
                        root.freeBytes(), root.lastCapabilityCheckAt(), root.lastScanAt()))
                .toList());
    }

    @PostMapping("/preview")
    @PreAuthorize("isAuthenticated()")
    Object preview(@RequestBody Location input, Principal principal) {
        if (permissions != null) permissions.require(principal, "settings.roots.edit");
        return withLocationErrorMapping(() -> registration.preview(input.path()));
    }

    @PostMapping
    @PreAuthorize("isAuthenticated()")
    LibraryRoot create(@RequestBody Registration input, Principal principal) {
        if (permissions != null) permissions.require(principal, "settings.roots.edit");
        return withLocationErrorMapping(() -> registration.create(
                input.name(), input.path(), input.expectedFingerprint(), input.idempotencyKey()));
    }

    @PostMapping("/check")
    @PreAuthorize("isAuthenticated()")
    RootList check(Principal principal) {
        if (permissions != null) permissions.require(principal, "settings.roots.edit");
        return withLocationErrorMapping(() -> {
            capabilities.checkAll();
            if (!content.scanAll()) {
                throw ApiException.localized(HttpStatus.SERVICE_UNAVAILABLE,
                        "CONTENT_SCAN_FAILED", "error.library_root.content_scan_failed");
            }
            return new RootList(roots.findAll());
        });
    }

    private <T> T withLocationErrorMapping(Supplier<T> action) {
        try {
            return action.get();
        } catch (IllegalArgumentException error) {
            throw ApiException.localizedBadRequest("INVALID_LIBRARY_LOCATION", "error.library_root.invalid_location");
        }
    }

    public record Location(String path) {}
    public record Registration(String name, String path, String expectedFingerprint, UUID idempotencyKey) {}
    public record RootList(List<LibraryRoot> items) {}
}
