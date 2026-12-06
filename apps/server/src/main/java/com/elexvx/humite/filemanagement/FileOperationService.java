package com.elexvx.humite.filemanagement;

import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.filemanagement.FileOperationModels.ExecuteRequest;
import com.elexvx.humite.filemanagement.FileOperationModels.FileConflict;
import com.elexvx.humite.filemanagement.FileOperationModels.FileVersionList;
import com.elexvx.humite.filemanagement.FileOperationModels.FileVersionView;
import com.elexvx.humite.filemanagement.FileOperationModels.Operation;
import com.elexvx.humite.filemanagement.FileOperationModels.Preview;
import com.elexvx.humite.filemanagement.FileOperationModels.PreviewRequest;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.UserRepository;
import java.io.IOException;
import java.nio.file.FileStore;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;

// 预览负责收集冲突；重命名直接同步执行，其余文件写入由 Worker 异步执行。
// Preview collects conflicts; renames execute synchronously while other NAS writes are queued for the worker.
@Service
public class FileOperationService {
    private final com.elexvx.humite.auth.RolePermissionService permissions;
    private final BookRepository books;
    private final LibraryRootRepository roots;
    private final UserRepository users;
    private final FileOperationRepository operations;
    private final PathPolicy pathPolicy;
    private final FileFingerprints fingerprints;
    private final FileLeaseRepository leases;
    private final RecycleBinRepository recycleBin;
    private final FileVersionRepository versions;
    private final HumiteMessages messages;
    private final FileTransactionExecutor executor;

    public FileOperationService(BookRepository books, LibraryRootRepository roots, UserRepository users,
                                FileOperationRepository operations, PathPolicy pathPolicy,
                                FileFingerprints fingerprints, FileLeaseRepository leases,
                                RecycleBinRepository recycleBin, FileVersionRepository versions,
                                com.elexvx.humite.auth.RolePermissionService permissions) {
        this(books, roots, users, operations, pathPolicy, fingerprints, leases, recycleBin, versions, permissions,
                (HumiteMessages) null, null);
    }

    public FileOperationService(BookRepository books, LibraryRootRepository roots, UserRepository users,
                                FileOperationRepository operations, PathPolicy pathPolicy,
                                FileFingerprints fingerprints, FileLeaseRepository leases,
                                RecycleBinRepository recycleBin, FileVersionRepository versions,
                                com.elexvx.humite.auth.RolePermissionService permissions,
                                FileTransactionExecutor executor) {
        this(books, roots, users, operations, pathPolicy, fingerprints, leases, recycleBin, versions, permissions,
                (HumiteMessages) null, executor);
    }

    @Autowired
    public FileOperationService(BookRepository books, LibraryRootRepository roots, UserRepository users,
                                FileOperationRepository operations, PathPolicy pathPolicy,
                                FileFingerprints fingerprints, FileLeaseRepository leases,
                                RecycleBinRepository recycleBin, FileVersionRepository versions,
                                com.elexvx.humite.auth.RolePermissionService permissions,
                                ObjectProvider<HumiteMessages> messagesProvider,
                                ObjectProvider<FileTransactionExecutor> executorProvider) {
        this(books, roots, users, operations, pathPolicy, fingerprints, leases, recycleBin, versions, permissions,
                messagesProvider == null ? null : messagesProvider.getIfAvailable(),
                executorProvider == null ? null : executorProvider.getIfAvailable());
    }

    private FileOperationService(BookRepository books, LibraryRootRepository roots, UserRepository users,
                                 FileOperationRepository operations, PathPolicy pathPolicy,
                                 FileFingerprints fingerprints, FileLeaseRepository leases,
                                 RecycleBinRepository recycleBin, FileVersionRepository versions,
                                 com.elexvx.humite.auth.RolePermissionService permissions,
                                 HumiteMessages messages,
                                 FileTransactionExecutor executor) {
        this.permissions = permissions;
        this.books = books;
        this.roots = roots;
        this.users = users;
        this.operations = operations;
        this.pathPolicy = pathPolicy;
        this.fingerprints = fingerprints;
        this.leases = leases;
        this.recycleBin = recycleBin;
        this.versions = versions;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
        this.executor = executor;
    }

    public Preview previewTitleRename(BookFile file, String titleStem, Principal principal) {
        return preview(new PreviewRequest(file.id(), FileOperationType.RENAME, null, titleStem,
                file.fingerprint(), null, null), principal, true);
    }

    public Preview preview(PreviewRequest input, Principal principal) {
        return preview(input, principal, false);
    }

    private Preview preview(PreviewRequest input, Principal principal, boolean literalTitle) {
        var actor = users.findByUsername(principal.getName()).orElseThrow();
        requirePermission(principal, input.type());
        if (input.recycleBinEntryId() != null) return previewRecycle(input, actor.id());
        if (input.type() == FileOperationType.RESTORE || input.type() == FileOperationType.PURGE) {
            throw invalid("PREVIEW_TARGET_REQUIRED", "error.file_op.preview_target_required");
        }
        if (input.bookFileId() == null) throw invalid("BOOK_FILE_REQUIRED", "error.file_op.book_file_required");
        BookFile file = books.findFile(input.bookFileId()).or(() -> books.findPreferredFile(input.bookFileId()))
                .orElseThrow(() -> ApiException.localizedNotFound("BOOK_FILE_NOT_FOUND", "error.file_op.book_file_not_found"));
        LibraryRoot sourceRoot = roots.findById(file.libraryRootId()).orElseThrow();
        LibraryRoot targetRoot = input.type() == FileOperationType.RENAME || input.targetRootId() == null
                ? sourceRoot : roots.findById(input.targetRootId())
                .orElseThrow(() -> ApiException.localizedNotFound("TARGET_ROOT_NOT_FOUND", "error.file_op.target_root_not_found"));
        String targetRelative = input.targetPath();
        if (input.type() == FileOperationType.MOVE && input.targetRootId() == null && targetRelative != null) {
            int slash = targetRelative.indexOf('/');
            if (slash > 0) {
                var namedRoot = roots.findByName(targetRelative.substring(0, slash));
                if (namedRoot.isPresent()) {
                    targetRoot = namedRoot.get();
                    targetRelative = targetRelative.substring(slash + 1);
                }
            }
        }

        List<FileConflict> conflicts = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        String sourceDisplay = sourceRoot.name() + "/" + file.relativePath();
        String targetDisplay = null;
        long requiredBytes = 0;
        try {
            if (literalTitle || input.type() == FileOperationType.RENAME) {
                pathPolicy.requireNoSymbolicLinks(rootPath(sourceRoot), file.relativePath());
            }
            Path source = pathPolicy.resolveExisting(rootPath(sourceRoot), file.relativePath());
            String actualFingerprint = fingerprints.sha256(source);
            if (!actualFingerprint.equals(input.expectedFingerprint()) || !actualFingerprint.equals(file.fingerprint())) {
                conflicts.add(new FileConflict("SOURCE_CHANGED", messages.get("file_op.conflict.source_changed"), sourceDisplay));
            }
            if (!sourceRoot.canWrite()) {
                conflicts.add(new FileConflict("ROOT_READ_ONLY", messages.get("file_op.conflict.source_root_read_only"), sourceRoot.name()));
            }
            if (leases.hasActiveReadLease(file.id())) {
                warnings.add(messages.get("file_op.warning.active_read_lease"));
            }

            if (input.type() == FileOperationType.RENAME || input.type() == FileOperationType.MOVE) {
                if (targetRelative == null || targetRelative.isBlank()) {
                    throw ApiException.localizedBadRequest("TARGET_REQUIRED", "error.file_op.target_required");
                }
                targetRelative = input.type() == FileOperationType.RENAME
                        ? (literalTitle ? BookTitleFilename.inDirectory(file.relativePath(), targetRelative, file.format(), pathPolicy)
                                : RenameTargetPath.resolve(file, targetRelative, pathPolicy))
                        : pathPolicy.normalizeRelative(targetRelative);
                if (input.type() == FileOperationType.MOVE) ensureExtension(file, targetRelative);
                Path target = pathPolicy.resolveTarget(rootPath(targetRoot), targetRelative);
                targetDisplay = targetRoot.name() + "/" + targetRelative;
                if (!targetRoot.canWrite()) {
                    conflicts.add(new FileConflict("ROOT_READ_ONLY", messages.get("file_op.conflict.target_root_read_only"), targetRoot.name()));
                }
                if (pathPolicy.targetConflict(source, target)) {
                    conflicts.add(new FileConflict("TARGET_EXISTS", messages.get("file_op.conflict.target_exists"), targetDisplay));
                }
                if (!targetRoot.id().equals(sourceRoot.id())) {
                    requiredBytes = file.sizeBytes();
                    FileStore store = Files.getFileStore(rootPath(targetRoot));
                    if (store.getUsableSpace() < requiredBytes + 64L * 1024 * 1024) {
                        conflicts.add(new FileConflict("INSUFFICIENT_SPACE", messages.get("file_op.conflict.insufficient_space"), targetRoot.name()));
                    }
                    warnings.add(messages.get("file_op.warning.cross_root_move"));
                }
            }
            if (input.type() == FileOperationType.TRASH) warnings.add(messages.get("file_op.warning.trash"));
            if (input.type() == FileOperationType.WRITE_METADATA) {
                if (file.encrypted() || file.drmProtected() || file.digitallySigned()) {
                    conflicts.add(new FileConflict("WRITEBACK_PROTECTED", messages.get("file_op.conflict.writeback_protected"), sourceDisplay));
                }
                warnings.add(messages.get("file_op.warning.write_metadata"));
            }
        } catch (ApiException exception) {
            throw exception;
        } catch (IOException exception) {
            conflicts.add(new FileConflict("ROOT_OFFLINE", messages.get("file_op.conflict.root_offline", exception.getMessage()), sourceDisplay));
        }

        return operations.savePreview(actor.id(), input.type(), file.id(), sourceRoot.id(), targetRoot.id(), sourceDisplay,
                targetDisplay, input.expectedFingerprint(), requiredBytes, conflicts, warnings, null, null);
    }

    // 幂等键按操作者隔离且绑定同一预览与指纹，不能重复用于不同请求。
    // Idempotency keys are actor-scoped and bound to the same preview and fingerprint, not reusable for another request.
    public Operation execute(ExecuteRequest input, String idempotencyKey, Principal principal) {
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > 160) {
            throw ApiException.localizedBadRequest("IDEMPOTENCY_KEY_REQUIRED", "error.file_op.idempotency_key_required");
        }
        var actor = users.findByUsername(principal.getName()).orElseThrow();
        var existing = operations.findIdempotency(actor.id(), idempotencyKey);
        if (existing.isPresent()) {
            requirePermission(principal, existing.get().type());
            requireSameRequest(existing.get(), input);
            return existing.get().operation();
        }
        var preview = operations.findPreview(input.previewToken())
                .orElseThrow(() -> ApiException.localizedNotFound("PREVIEW_NOT_FOUND", "error.file_op.preview_not_found"));
        requirePermission(principal, preview.type());
        if (!preview.requestedBy().equals(actor.id())) {
            throw ApiException.localizedForbidden("PREVIEW_OWNER_MISMATCH", "error.file_op.preview_owner_mismatch");
        }
        if (preview.expiresAt().isBefore(OffsetDateTime.now())) {
            throw ApiException.localizedConflict("PREVIEW_EXPIRED", "error.file_op.preview_expired");
        }
        if (!"[]".equals(preview.conflictsJson())) {
            throw ApiException.localizedConflict("PREVIEW_HAS_CONFLICTS", "error.file_op.preview_has_conflicts");
        }
        if (!preview.expectedFingerprint().equals(input.expectedFingerprint())) {
            throw ApiException.localizedConflict("FINGERPRINT_MISMATCH", "error.file_op.fingerprint_mismatch");
        }

        try {
            // 预览和提交之间存在时间窗口，提交前必须重读源文件指纹。
            // Preview and submission are separated in time, so reread the source fingerprint before queuing.
            String actual = fingerprints.sha256(previewSource(preview));
            if (!actual.equals(preview.expectedFingerprint())) {
                throw ApiException.localizedConflict("SOURCE_CHANGED", "error.file_op.source_changed_after_preview");
            }
        } catch (IOException exception) {
            throw ApiException.localizedConflict("SOURCE_UNAVAILABLE", "error.file_op.source_unavailable");
        }
        Operation operation;
        try {
            operation = operations.create(actor.id(), idempotencyKey, preview);
        } catch (FileOperationRepository.BookFileBusyException exception) {
            throw ApiException.localizedConflict("BOOK_FILE_BUSY", "error.file_op.book_file_busy");
        } catch (DataIntegrityViolationException exception) {
            var concurrent = operations.findIdempotency(actor.id(), idempotencyKey).orElseThrow(() -> exception);
            if (!Objects.equals(concurrent.previewToken(), input.previewToken())
                    || !Objects.equals(concurrent.expectedFingerprint(), input.expectedFingerprint())) {
                throw ApiException.localizedConflict("IDEMPOTENCY_KEY_REUSED", "error.file_op.idempotency_key_reused");
            }
            return concurrent.operation();
        }
        if (preview.type() == FileOperationType.RENAME && executor != null) {
            var execution = operations.claim(operation.id()).orElseThrow(() ->
                    ApiException.localizedConflict("BOOK_FILE_BUSY", "error.file_op.book_file_busy"));
            executor.execute(execution);
            return operations.find(operation.id()).orElse(operation);
        }
        return operation;
    }

    public Operation executeWriteMetadataSync(ExecuteRequest input, String idempotencyKey, Principal principal) {
        Operation operation = execute(input, idempotencyKey, principal);
        if (operation.type() != FileOperationType.WRITE_METADATA) {
            throw ApiException.localizedBadRequest(
                    "INVALID_OPERATION_TYPE", "error.file_op.invalid_writeback_operation");
        }
        if (operation.status() == FileOperationStatus.PLANNED && executor != null) {
            var execution = operations.claim(operation.id()).orElseThrow(() ->
                    ApiException.localizedConflict("BOOK_FILE_BUSY", "error.file_op.book_file_busy"));
            executor.execute(execution);
            return operations.find(operation.id()).orElse(operation);
        }
        return operation;
    }

    public Operation executeForRecycleEntry(UUID entryId, FileOperationType type, ExecuteRequest input,
                                            String idempotencyKey, Principal principal) {
        var actor = users.findByUsername(principal.getName()).orElseThrow();
        var existing = operations.findIdempotency(actor.id(), idempotencyKey);
        if (existing.isPresent()) {
            requirePermission(principal, existing.get().type());
            requireSameRequest(existing.get(), input);
            if (!Objects.equals(existing.get().recycleBinEntryId(), entryId) || existing.get().type() != type) {
                throw ApiException.localizedConflict("IDEMPOTENCY_KEY_REUSED", "error.file_op.idempotency_key_reused_recycle");
            }
            return existing.get().operation();
        }
        var preview = operations.findPreview(input.previewToken())
                .orElseThrow(() -> ApiException.localizedNotFound("PREVIEW_NOT_FOUND", "error.file_op.preview_not_found"));
        if (preview.recycleBinEntryId() == null || !preview.recycleBinEntryId().equals(entryId) || preview.type() != type) {
            throw ApiException.localizedConflict("PREVIEW_TARGET_MISMATCH", "error.file_op.preview_target_mismatch_recycle");
        }
        return execute(input, idempotencyKey, principal);
    }

    public FileVersionList listVersions(UUID bookFileId, Principal principal) {
        permissions.require(principal, "settings.recycle.view");
        books.findFile(bookFileId)
                .orElseThrow(() -> ApiException.localizedNotFound("BOOK_FILE_NOT_FOUND", "error.file_op.book_file_not_found"));
        return new FileVersionList(versions.listForFile(bookFileId).stream()
                .map(version -> new FileVersionView(version.id(), version.sourcePath(), version.fingerprint(),
                        version.sizeBytes(), version.reason(), version.createdAt(), version.expiresAt(), version.restoredAt()))
                .toList());
    }

    public Preview previewVersionRestore(UUID versionId, String expectedFingerprint, Principal principal) {
        permissions.require(principal, "settings.recycle.restore");
        var actor = users.findByUsername(principal.getName()).orElseThrow();
        var version = versions.find(versionId)
                .orElseThrow(() -> ApiException.localizedNotFound("FILE_VERSION_NOT_FOUND", "error.file_op.version_not_found"));
        if (!version.expiresAt().isAfter(OffsetDateTime.now())) {
            throw ApiException.localizedConflict("FILE_VERSION_EXPIRED", "error.file_op.version_expired");
        }
        var file = books.findFile(version.bookFileId())
                .orElseThrow(() -> ApiException.localizedNotFound("BOOK_FILE_NOT_FOUND", "error.file_op.book_file_not_found"));
        if (file.status() != com.elexvx.humite.catalog.BookFileStatus.AVAILABLE) {
            throw ApiException.localizedConflict("BOOK_FILE_UNAVAILABLE", "error.file_op.book_file_unavailable_version");
        }
        String expectedVersionPrefix = ".humite-versions/" + file.id() + "/";
        if (!version.bookFileId().equals(file.id()) || !version.libraryRootId().equals(file.libraryRootId())
                || !InternalPaths.startsWith(version.versionPath(), expectedVersionPrefix)) {
            throw ApiException.localizedConflict("VERSION_MISMATCH", "error.file_op.version_mismatch");
        }

        LibraryRoot root = roots.findById(file.libraryRootId()).orElseThrow();
        String display = root.name() + "/" + file.relativePath();
        List<FileConflict> conflicts = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        if (!root.canWrite()) conflicts.add(new FileConflict("ROOT_READ_ONLY", messages.get("file_op.conflict.root_read_only"), root.name()));
        try {
            pathPolicy.requireNoSymbolicLinks(rootPath(root), file.relativePath());
            Path current = pathPolicy.resolveExisting(rootPath(root), file.relativePath());
            String actual = fingerprints.sha256(current);
            if (!actual.equals(expectedFingerprint) || !actual.equals(file.fingerprint())) {
                conflicts.add(new FileConflict("SOURCE_CHANGED", messages.get("file_op.conflict.version_source_changed"), display));
            }
            Path archived = resolveVersionFile(root, file.id(), version.versionPath());
            if (!fingerprints.sha256(archived).equals(version.fingerprint())) {
                conflicts.add(new FileConflict("VERSION_CHANGED", messages.get("file_op.conflict.version_changed"), version.sourcePath()));
            }
            if (leases.hasActiveReadLease(file.id())) warnings.add(messages.get("file_op.warning.active_read_lease"));
            warnings.add(messages.get("file_op.warning.version_restore"));
        } catch (ApiException exception) {
            throw exception;
        } catch (IOException exception) {
            conflicts.add(new FileConflict("VERSION_UNAVAILABLE", messages.get("file_op.conflict.version_unavailable"), display));
        }

        return operations.savePreview(actor.id(), FileOperationType.RESTORE, file.id(), root.id(), root.id(),
                display, display, expectedFingerprint, 0, conflicts, warnings, null, version.id());
    }

    public Operation executeForVersion(UUID versionId, ExecuteRequest input, String idempotencyKey, Principal principal) {
        if (idempotencyKey == null || idempotencyKey.isBlank() || idempotencyKey.length() > 160) {
            throw ApiException.localizedBadRequest("IDEMPOTENCY_KEY_REQUIRED", "error.file_op.idempotency_key_required");
        }
        var actor = users.findByUsername(principal.getName()).orElseThrow();
        var existing = operations.findIdempotency(actor.id(), idempotencyKey);
        if (existing.isPresent()) {
            requirePermission(principal, existing.get().type());
            requireSameRequest(existing.get(), input);
            if (existing.get().type() != FileOperationType.RESTORE
                    || !Objects.equals(existing.get().fileVersionId(), versionId)) {
                throw ApiException.localizedConflict("IDEMPOTENCY_KEY_REUSED", "error.file_op.idempotency_key_reused_version");
            }
            return existing.get().operation();
        }
        var preview = operations.findPreview(input.previewToken())
                .orElseThrow(() -> ApiException.localizedNotFound("PREVIEW_NOT_FOUND", "error.file_op.preview_not_found"));
        if (preview.type() != FileOperationType.RESTORE || !Objects.equals(preview.fileVersionId(), versionId)) {
            throw ApiException.localizedConflict("PREVIEW_TARGET_MISMATCH", "error.file_op.preview_target_mismatch_version");
        }
        return execute(input, idempotencyKey, principal);
    }

    private void requirePermission(Principal principal, FileOperationType type) {
        permissions.require(principal, switch (type) {
            case TRASH -> "library.trash";
            case RESTORE -> "settings.recycle.restore";
            case PURGE -> "settings.recycle.purge";
            default -> "library.files";
        });
        if (type == FileOperationType.MOVE) {
            throw ApiException.localizedForbidden("BOOK_MOVE_DISABLED", "error.file_op.move_disabled");
        }
    }

    private void requireSameRequest(FileOperationRepository.IdempotencyRecord existing, ExecuteRequest input) {
        if (!Objects.equals(existing.previewToken(), input.previewToken())
                || !Objects.equals(existing.expectedFingerprint(), input.expectedFingerprint())) {
            throw ApiException.localizedConflict("IDEMPOTENCY_KEY_REUSED", "error.file_op.idempotency_key_reused");
        }
    }

    private Preview previewRecycle(PreviewRequest input, UUID actorId) {
        if (input.type() != FileOperationType.RESTORE && input.type() != FileOperationType.PURGE) {
            throw invalid("RECYCLE_OPERATION_INVALID", "error.file_op.recycle_operation_invalid");
        }
        var entry = recycleBin.find(input.recycleBinEntryId())
                .orElseThrow(() -> ApiException.localizedNotFound("RECYCLE_ENTRY_NOT_FOUND", "error.file_op.recycle_entry_not_found"));
        if (!entry.active()) {
            throw ApiException.localizedConflict("RECYCLE_ENTRY_INACTIVE", "error.file_op.recycle_entry_inactive");
        }
        var file = books.findFile(entry.bookFileId()).orElseThrow();
        var root = roots.findById(entry.libraryRootId()).orElseThrow();
        List<FileConflict> conflicts = new ArrayList<>();
        List<String> warnings = new ArrayList<>();
        String sourceDisplay = root.name() + "/" + entry.trashPath();
        String targetDisplay = input.type() == FileOperationType.RESTORE ? root.name() + "/" + entry.originalPath() : null;
        try {
            Path source = internalExisting(root, entry.trashPath());
            String actual = fingerprints.sha256(source);
            if (!actual.equals(entry.fingerprint()) || !actual.equals(input.expectedFingerprint())) {
                conflicts.add(new FileConflict("SOURCE_CHANGED", messages.get("file_op.conflict.recycle_source_changed"), sourceDisplay));
            }
            if (!root.canWrite()) conflicts.add(new FileConflict("ROOT_READ_ONLY", messages.get("file_op.conflict.root_read_only"), root.name()));
            if (leases.hasActiveReadLease(file.id())) warnings.add(messages.get("file_op.warning.active_read_lease"));
            if (input.type() == FileOperationType.RESTORE) {
                Path target = pathPolicy.resolveTarget(rootPath(root), entry.originalPath());
                if (Files.exists(target, LinkOption.NOFOLLOW_LINKS) || pathPolicy.hasCaseInsensitiveConflict(target)) {
                    conflicts.add(new FileConflict("TARGET_EXISTS", messages.get("file_op.conflict.recycle_target_exists"), targetDisplay));
                }
                warnings.add(messages.get("file_op.warning.recycle_restore"));
            } else {
                warnings.add(messages.get("file_op.warning.recycle_purge"));
            }
        } catch (ApiException exception) {
            throw exception;
        } catch (IOException exception) {
            conflicts.add(new FileConflict("ROOT_OFFLINE", messages.get("file_op.conflict.root_offline", exception.getMessage()), sourceDisplay));
        }
        return operations.savePreview(actorId, input.type(), file.id(), root.id(), root.id(), sourceDisplay,
                targetDisplay, input.expectedFingerprint(), 0, conflicts, warnings, entry.id(), null);
    }

    private Path previewSource(FileOperationRepository.PreviewRecord preview) throws IOException {
        var root = roots.findById(preview.sourceRootId()).orElseThrow();
        if (preview.recycleBinEntryId() != null) {
            var entry = recycleBin.find(preview.recycleBinEntryId())
                    .orElseThrow(() -> ApiException.localizedNotFound("RECYCLE_ENTRY_NOT_FOUND", "error.file_op.recycle_entry_not_found"));
            if (!entry.active()) {
                throw ApiException.localizedConflict("RECYCLE_ENTRY_INACTIVE", "error.file_op.recycle_entry_inactive");
            }
            return internalExisting(root, entry.trashPath());
        }
        var file = books.findFile(preview.bookFileId()).orElseThrow();
        return pathPolicy.resolveExisting(rootPath(root), file.relativePath());
    }

    private Path internalExisting(LibraryRoot root, String relative) throws IOException {
        Path canonicalRoot = rootPath(root).toRealPath();
        Path candidate = canonicalRoot.resolve(relative).normalize();
        if (!candidate.startsWith(canonicalRoot) || Files.isSymbolicLink(candidate)) {
            throw invalid("UNSAFE_INTERNAL_PATH", "error.file_op.unsafe_internal_path");
        }
        Path real = candidate.toRealPath();
        if (!real.startsWith(canonicalRoot)) throw invalid("UNSAFE_INTERNAL_PATH", "error.file_op.unsafe_internal_path");
        return real;
    }

    private Path resolveVersionFile(LibraryRoot root, UUID fileId, String relative) throws IOException {
        String expectedPrefix = ".humite-versions/" + fileId + "/";
        if (!InternalPaths.startsWith(relative, expectedPrefix)) {
            throw invalid("UNSAFE_VERSION_PATH", "error.file_op.unsafe_version_path");
        }
        Path relativePath = Path.of(relative).normalize();
        if (relativePath.isAbsolute() || relativePath.startsWith("..")
                || !relativePath.toString().replace('\\', '/').equals(relative)) {
            throw invalid("UNSAFE_VERSION_PATH", "error.file_op.unsafe_version_path");
        }
        Path canonicalRoot = rootPath(root).toRealPath();
        Path candidate = canonicalRoot.resolve(relativePath).normalize();
        if (!candidate.startsWith(canonicalRoot)) throw invalid("UNSAFE_VERSION_PATH", "error.file_op.version_path_outside_root");
        Path segment = canonicalRoot;
        for (Path part : relativePath) {
            segment = segment.resolve(part);
            if (Files.isSymbolicLink(segment)) throw invalid("UNSAFE_VERSION_PATH", "error.file_op.version_path_symlink");
        }
        if (!Files.isRegularFile(candidate, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException(messages.get("error.file_op.version_file_missing"));
        }
        Path real = candidate.toRealPath();
        if (!real.startsWith(canonicalRoot)) throw invalid("UNSAFE_VERSION_PATH", "error.file_op.version_path_outside_root");
        return real;
    }

    private ApiException invalid(String code, String messageKey, Object... args) {
        return ApiException.localized(HttpStatus.BAD_REQUEST, code, messageKey, args);
    }

    private Path rootPath(LibraryRoot root) {
        return Path.of(root.canonicalPath() == null ? root.configuredPath() : root.canonicalPath());
    }

    private void ensureExtension(BookFile file, String targetRelative) {
        String expected = "." + file.format().name().toLowerCase(Locale.ROOT);
        if (!targetRelative.toLowerCase(Locale.ROOT).endsWith(expected)) {
            throw ApiException.localizedBadRequest(
                    "FORMAT_EXTENSION_MISMATCH", "error.file_op.format_extension_mismatch", expected);
        }
    }
}
