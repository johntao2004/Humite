package com.elexvx.humite.ingestion.upload;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.config.HumiteProperties;
import java.security.Principal;
import org.springframework.stereotype.Service;

/** Advisory only: the receive/commit paths independently hash and claim the actual content. */
@Service
public class UploadPrecheckService {
    public enum Match { NONE, CATALOG, DRAFT }
    private final BookUploadRepository uploads;
    private final BookRepository books;
    private final RolePermissionService permissions;
    private final HumiteProperties properties;

    public UploadPrecheckService(BookUploadRepository uploads, BookRepository books,
                                 RolePermissionService permissions, HumiteProperties properties) {
        this.uploads = uploads;
        this.books = books;
        this.permissions = permissions;
        this.properties = properties;
    }

    public Match check(String fingerprint, long sizeBytes, Principal principal) {
        permissions.require(principal, "library.upload");
        var actor = permissions.actor(principal);
        if (!actor.canManageFiles()) throw ApiException.localizedForbidden("ACCESS_DENIED", "error.upload.forbidden");
        if (fingerprint == null || !fingerprint.matches("sha256:[0-9a-f]{64}")
                || sizeBytes <= 0 || sizeBytes > properties.upload().maxFileSize()) {
            throw ApiException.localizedBadRequest("INVALID_UPLOAD_PRECHECK", "error.upload.precheck_invalid");
        }
        // The regular catalog is shared by library.view users. Never probe vault or unavailable files.
        if (permissions.snapshot(principal).grants().contains("library.view")
                && books.hasAvailableFingerprint(fingerprint, sizeBytes)) return Match.CATALOG;
        if (uploads.hasOwnedPendingFingerprint(actor.id(), fingerprint, sizeBytes)) return Match.DRAFT;
        return Match.NONE;
    }
}
