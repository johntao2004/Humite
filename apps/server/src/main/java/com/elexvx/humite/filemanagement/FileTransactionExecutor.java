package com.elexvx.humite.filemanagement;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.catalog.BookFileStatus;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.filemanagement.FileOperationRepository.ExecutionRecord;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Locale;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.i18n.LocaleContext;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

// 文件与数据库无法共享事务；各操作显式恢复路径并记录失败或回滚状态。
// Files and database rows cannot share a transaction; operations explicitly compensate paths and record failure/rollback status.
@Service
public class FileTransactionExecutor {
    private static final Logger log = LoggerFactory.getLogger(FileTransactionExecutor.class);
    private final FileOperationRepository operations;
    private final BookRepository books;
    private final LibraryRootRepository roots;
    private final RecycleBinRepository recycleBin;
    private final FileVersionRepository versions;
    private final FileLeaseRepository leases;
    private final FileFingerprints fingerprints;
    private final FileInspector inspector;
    private final MetadataWriteService metadataWriter;
    private final AuditService audit;
    private final HumiteProperties properties;
    private final PathPolicy pathPolicy;
    private final HumiteMessages messages;
    private final UserRepository users;
    private final SiteSettingsService siteSettings;

    public FileTransactionExecutor(FileOperationRepository operations, BookRepository books, LibraryRootRepository roots,
                                   RecycleBinRepository recycleBin, FileVersionRepository versions,
                                   FileLeaseRepository leases, FileFingerprints fingerprints, FileInspector inspector,
                                   MetadataWriteService metadataWriter, AuditService audit, HumiteProperties properties,
                                   PathPolicy pathPolicy) {
        this(operations, books, roots, recycleBin, versions, leases, fingerprints, inspector, metadataWriter, audit,
                properties, pathPolicy, (HumiteMessages) null, null, null);
    }

    @Autowired
    public FileTransactionExecutor(FileOperationRepository operations, BookRepository books, LibraryRootRepository roots,
                                   RecycleBinRepository recycleBin, FileVersionRepository versions,
                                   FileLeaseRepository leases, FileFingerprints fingerprints, FileInspector inspector,
                                   MetadataWriteService metadataWriter, AuditService audit, HumiteProperties properties,
                                   PathPolicy pathPolicy, ObjectProvider<HumiteMessages> messagesProvider,
                                   ObjectProvider<UserRepository> usersProvider,
                                   ObjectProvider<SiteSettingsService> siteSettingsProvider) {
        this(operations, books, roots, recycleBin, versions, leases, fingerprints, inspector, metadataWriter, audit,
                properties, pathPolicy,
                messagesProvider == null ? null : messagesProvider.getIfAvailable(),
                usersProvider == null ? null : usersProvider.getIfAvailable(),
                siteSettingsProvider == null ? null : siteSettingsProvider.getIfAvailable());
    }

    private FileTransactionExecutor(FileOperationRepository operations, BookRepository books, LibraryRootRepository roots,
                                    RecycleBinRepository recycleBin, FileVersionRepository versions,
                                    FileLeaseRepository leases, FileFingerprints fingerprints, FileInspector inspector,
                                    MetadataWriteService metadataWriter, AuditService audit, HumiteProperties properties,
                                    PathPolicy pathPolicy, HumiteMessages messages,
                                    UserRepository users, SiteSettingsService siteSettings) {
        this.operations = operations;
        this.books = books;
        this.roots = roots;
        this.recycleBin = recycleBin;
        this.versions = versions;
        this.leases = leases;
        this.fingerprints = fingerprints;
        this.inspector = inspector;
        this.metadataWriter = metadataWriter;
        this.audit = audit;
        this.properties = properties;
        this.pathPolicy = pathPolicy;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
        this.users = users;
        this.siteSettings = siteSettings;
    }

    public void execute(ExecutionRecord operation) {
        Locale targetLocale = resolveExecutionLocale(operation);
        LocaleContext previousContext = LocaleContextHolder.getLocaleContext();
        boolean shouldBindLocale = previousContext == null || previousContext.getLocale() == null;
        BookFile file = null;
        FileLeaseRepository.Lease lease = null;
        try {
            if (shouldBindLocale) {
                LocaleContextHolder.setLocale(targetLocale);
            }
            file = books.findFile(operation.bookFileId()).orElse(null);
            log.info("Starting file operation operationId={} type={}", operation.id(), operation.type());
            if (file == null) throw new OperationFailure("BOOK_FILE_MISSING", "file_op.error.book_file_missing");
            lease = waitForWriteLease(file.id(), operation.id());
            String result = switch (operation.type()) {
                case RENAME, MOVE -> move(operation, file);
                case TRASH -> trash(operation, file);
                case WRITE_METADATA -> writeMetadata(operation, file);
                case RESTORE -> restore(operation, file);
                case PURGE -> purge(operation, file);
            };
            operations.succeed(operation.id(), result);
            audit.record(operation.requestedBy(), operation.type().name(), "BOOK_FILE", file.id().toString(),
                    operation.sourcePath(), operation.targetPath(), operation.expectedFingerprint(), result, "SUCCEEDED", "{}");
            log.info("Completed file operation operationId={} type={}", operation.id(), operation.type());
        } catch (Exception exception) {
            if (exception instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            String code = exception instanceof OperationFailure failure ? failure.code : "FILE_OPERATION_FAILED";
            boolean rolledBack = code.endsWith("_ROLLED_BACK") || code.equals("SOURCE_TRASH_FAILED");
            String detail = safeMessage(exception, targetLocale);
            if (rolledBack) operations.rolledBack(operation.id(), code, detail);
            else operations.fail(operation.id(), code, detail);
            if (file != null && file.status() == BookFileStatus.OPERATING) {
                BookFileStatus fallback = operation.type() == FileOperationType.PURGE
                        || (operation.type() == FileOperationType.RESTORE && operation.recycleBinEntryId() != null)
                        ? BookFileStatus.TRASHED : BookFileStatus.AVAILABLE;
                books.updateFileStatus(file.id(), fallback);
            }
            audit.record(operation.requestedBy(), operation.type().name(), "BOOK_FILE",
                    file == null ? null : file.id().toString(), operation.sourcePath(), operation.targetPath(),
                    operation.expectedFingerprint(), null, rolledBack ? "ROLLED_BACK" : "FAILED", "{\"code\":\"" + code + "\"}");
            if (org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()) {
                org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                        new org.springframework.transaction.support.TransactionSynchronization() {
                            @Override public void afterCompletion(int status) {
                                if (status == STATUS_COMMITTED) return;
                                try {
                                    audit.recordIndependent(operation.requestedBy(), operation.type().name(), "BOOK_FILE",
                                            bookFileIdString(operation.bookFileId()), operation.sourcePath(), operation.targetPath(),
                                            operation.expectedFingerprint(), null, rolledBack ? "ROLLED_BACK" : "FAILED",
                                            "{\"code\":\"" + code + "\"}");
                                } catch (Exception auditFailure) {
                                    log.error("Unable to persist rolled-back operation failure operationId={}", operation.id(), auditFailure);
                                }
                            }
                        });
            }
            log.warn("File operation ended unsuccessfully operationId={} type={} status={} code={}",
                    operation.id(), operation.type(), rolledBack ? "ROLLED_BACK" : "FAILED", code, exception);
        } finally {
            try {
                if (lease != null) {
                    leases.release(lease);
                }
            } finally {
                if (shouldBindLocale) {
                    if (previousContext != null) {
                        LocaleContextHolder.setLocaleContext(previousContext);
                    } else {
                        LocaleContextHolder.resetLocaleContext();
                    }
                }
            }
        }
    }

    private String move(ExecutionRecord operation, BookFile file) throws IOException {
        LibraryRoot sourceRoot = root(operation.sourceRootId());
        LibraryRoot targetRoot = root(operation.targetRootId());
        pathPolicy.requireNoSymbolicLinks(rootPath(sourceRoot), file.relativePath());
        Path source = pathPolicy.resolveExisting(rootPath(sourceRoot), file.relativePath());
        verifyFingerprint(source, operation.expectedFingerprint());
        String targetRelative = relativeDisplay(operation.targetPath(), targetRoot.name());
        Path target = pathPolicy.resolveTarget(rootPath(targetRoot), targetRelative);
        if (pathPolicy.targetConflict(source, target)) {
            throw new OperationFailure("TARGET_EXISTS", "file_op.error.target_exists");
        }
        Files.createDirectories(target.getParent());

        if (sourceRoot.id().equals(targetRoot.id())) {
            operations.updateStage(operation.id(), "ATOMIC_MOVE");
            moveWithoutOverwrite(source, target);
            try {
                String fingerprint = fingerprints.sha256(target);
                BasicFileAttributes attributes = Files.readAttributes(target, BasicFileAttributes.class);
                books.updateFileLocation(file.id(), targetRoot.id(), targetRelative, normalized(targetRelative), fingerprint,
                        attributes.size(), attributes.lastModifiedTime().toInstant().atOffset(ZoneOffset.UTC));
                restoreRenameOnTransactionRollback(operation, sourceRoot, file.relativePath(), targetRelative, fingerprint);
                return fingerprint;
            } catch (Exception exception) {
                moveWithoutOverwrite(target, source);
                throw new OperationFailure("MOVE_ROLLED_BACK", "file_op.error.move_rolled_back", exception);
            }
        } else {
            return crossRootMove(operation, file, sourceRoot, targetRoot, source, target, targetRelative);
        }
    }

    /** Metadata saves may execute a rename inside a larger DB transaction. Restore the file if that transaction fails. */
    private void restoreRenameOnTransactionRollback(ExecutionRecord operation, LibraryRoot root, String original,
                                                     String renamed, String fingerprint) {
        if (operation.type() != FileOperationType.RENAME
                || !org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()) return;
        org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                new org.springframework.transaction.support.TransactionSynchronization() {
                    @Override public void afterCompletion(int status) {
                        if (status == STATUS_COMMITTED) return;
                        String outcome = "ROLLED_BACK";
                        try {
                            Path from = pathPolicy.resolveExisting(rootPath(root), renamed);
                            Path to = pathPolicy.resolveTarget(rootPath(root), original);
                            verifyFingerprint(from, fingerprint);
                            if (pathPolicy.targetConflict(from, to)) {
                                throw new IOException("Original path is occupied by another file");
                            }
                            moveWithoutOverwrite(from, to);
                        } catch (Exception exception) {
                            outcome = "FAILED";
                            log.error("Could not restore title rename after transaction rollback operationId={}", operation.id(), exception);
                        }
                        try {
                            audit.recordIndependent(operation.requestedBy(), "TITLE_SYNC_ROLLBACK", "BOOK_FILE",
                                    bookFileIdString(operation.bookFileId()), operation.targetPath(), operation.sourcePath(),
                                    fingerprint, fingerprint, outcome, "{}");
                        } catch (Exception exception) {
                            log.error("Could not audit title rename rollback operationId={}", operation.id(), exception);
                        }
                    }
                });
    }

    // 先复制刷盘并校验内容与可解析性，再落位目标并回收源文件。
    // Copy, flush and verify content/readability before placing the destination and trashing the source.
    private String crossRootMove(ExecutionRecord operation, BookFile file, LibraryRoot sourceRoot, LibraryRoot targetRoot,
                                 Path source, Path target, String targetRelative) throws IOException {
        operations.updateStage(operation.id(), "CHECKING_SPACE");
        long required = Files.size(source) + 64L * 1024 * 1024;
        if (Files.getFileStore(rootPath(targetRoot)).getUsableSpace() < required) {
            throw new OperationFailure("INSUFFICIENT_SPACE", "file_op.error.insufficient_space");
        }
        Path staging = internal(rootPath(targetRoot), ".humite-staging/" + operation.id() + "/" + target.getFileName() + ".part");
        Files.createDirectories(staging.getParent());
        String sourceFingerprint;
        String stagedFingerprint;
        try {
            operations.updateStage(operation.id(), "COPYING");
            copyAndForce(source, staging);
            operations.updateStage(operation.id(), "VERIFYING_SHA256");
            sourceFingerprint = fingerprints.sha256(source);
            stagedFingerprint = fingerprints.sha256(staging);
            if (!sourceFingerprint.equals(operation.expectedFingerprint())) {
                throw new OperationFailure("SOURCE_CHANGED", "file_op.error.source_changed_copy");
            }
            if (!sourceFingerprint.equals(stagedFingerprint)) {
                throw new OperationFailure("CHECKSUM_FAILED", "file_op.error.checksum_failed");
            }
            inspector.assertReadable(staging, file.format());
            operations.updateStage(operation.id(), "FINALIZING_TARGET");
            moveWithoutOverwrite(staging, target);
        } catch (Exception exception) {
            Files.deleteIfExists(staging);
            if (exception instanceof IOException io) throw io;
            throw exception;
        }
        String trashRelative = ".humite-trash/" + operation.id() + "/" + source.getFileName();
        Path trash = internal(rootPath(sourceRoot), trashRelative);
        RecycleBinRepository.RecycleEntry entry = null;
        try {
            operations.updateStage(operation.id(), "TRASHING_SOURCE");
            Files.createDirectories(trash.getParent());
            moveWithoutOverwrite(source, trash);
            entry = recycleBin.create(file.id(), sourceRoot.id(), file.relativePath(), trashRelative, sourceFingerprint,
                    Files.size(trash), operation.requestedBy(), OffsetDateTime.now().plus(properties.retention().recycleBin()));
            BasicFileAttributes attributes = Files.readAttributes(target, BasicFileAttributes.class);
            books.createMovedFileAndTrashSource(file, targetRoot.id(), targetRelative, normalized(targetRelative),
                    stagedFingerprint, attributes.size(), attributes.lastModifiedTime().toInstant().atOffset(ZoneOffset.UTC));
            return stagedFingerprint;
        } catch (Exception exception) {
            if (Files.exists(trash, java.nio.file.LinkOption.NOFOLLOW_LINKS)
                    && !Files.exists(source, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                moveWithoutOverwrite(trash, source);
            }
            Files.deleteIfExists(target);
            if (entry != null) recycleBin.delete(entry.id());
            throw new OperationFailure("SOURCE_TRASH_FAILED", "file_op.error.source_trash_failed", exception);
        }
    }

    private String trash(ExecutionRecord operation, BookFile file) throws IOException {
        LibraryRoot root = root(operation.sourceRootId());
        Path source = pathPolicy.resolveExisting(rootPath(root), file.relativePath());
        verifyFingerprint(source, operation.expectedFingerprint());
        String trashRelative = ".humite-trash/" + operation.id() + "/" + source.getFileName();
        Path target = internal(rootPath(root), trashRelative);
        Files.createDirectories(target.getParent());
        operations.updateStage(operation.id(), "ATOMIC_TRASH");
        moveWithoutOverwrite(source, target);
        RecycleBinRepository.RecycleEntry entry = null;
        try {
            entry = recycleBin.create(file.id(), root.id(), file.relativePath(), trashRelative, operation.expectedFingerprint(),
                    Files.size(target), operation.requestedBy(), OffsetDateTime.now().plus(properties.retention().recycleBin()));
            books.updateFileStatus(file.id(), BookFileStatus.TRASHED);
            return operation.expectedFingerprint();
        } catch (Exception exception) {
            if (Files.exists(target, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                moveWithoutOverwrite(target, source);
            }
            if (entry != null) recycleBin.delete(entry.id());
            books.updateFileStatus(file.id(), BookFileStatus.AVAILABLE);
            throw new OperationFailure("TRASH_ROLLED_BACK", "file_op.error.trash_rolled_back", exception);
        }
    }

    private String restore(ExecutionRecord operation, BookFile file) throws IOException {
        if (operation.fileVersionId() != null) return restoreVersion(operation, file);
        var entry = recycleBin.find(operation.recycleBinEntryId())
                .orElseThrow(() -> new OperationFailure("RECYCLE_ENTRY_MISSING", "file_op.error.recycle_entry_missing"));
        if (!entry.active()) throw new OperationFailure("RECYCLE_ENTRY_INACTIVE", "file_op.error.recycle_entry_inactive");
        LibraryRoot root = root(entry.libraryRootId());
        Path source = internal(rootPath(root), entry.trashPath());
        Path target = pathPolicy.resolveTarget(rootPath(root), entry.originalPath());
        verifyFingerprint(source, entry.fingerprint());
        if (Files.exists(target) || pathPolicy.hasCaseInsensitiveConflict(target)) {
            throw new OperationFailure("TARGET_EXISTS", "file_op.error.restore_target_exists");
        }
        Files.createDirectories(target.getParent());
        moveWithoutOverwrite(source, target);
        try {
            var attributes = Files.readAttributes(target, BasicFileAttributes.class);
            books.updateFileLocation(file.id(), root.id(), entry.originalPath(), normalized(entry.originalPath()), entry.fingerprint(),
                    attributes.size(), attributes.lastModifiedTime().toInstant().atOffset(ZoneOffset.UTC));
            recycleBin.markRestored(entry.id());
            return entry.fingerprint();
        } catch (Exception exception) {
            if (Files.exists(target, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                moveWithoutOverwrite(target, source);
            }
            books.updateFileStatus(file.id(), BookFileStatus.TRASHED);
            throw new OperationFailure("RESTORE_ROLLED_BACK", "file_op.error.restore_rolled_back", exception);
        }
    }

    private String restoreVersion(ExecutionRecord operation, BookFile file) throws IOException {
        var version = versions.find(operation.fileVersionId())
                .orElseThrow(() -> new OperationFailure("VERSION_MISSING", "file_op.error.version_missing"));
        String expectedVersionPrefix = ".humite-versions/" + file.id() + "/";
        if (!version.bookFileId().equals(file.id()) || !version.libraryRootId().equals(file.libraryRootId())
                || !InternalPaths.startsWith(version.versionPath(), expectedVersionPrefix)) {
            throw new OperationFailure("VERSION_MISMATCH", "file_op.error.version_mismatch");
        }
        LibraryRoot root = root(version.libraryRootId());
        pathPolicy.requireNoSymbolicLinks(rootPath(root), file.relativePath());
        Path current = pathPolicy.resolveExisting(rootPath(root), file.relativePath());
        verifyFingerprint(current, operation.expectedFingerprint());
        Path archived = internal(rootPath(root), version.versionPath());
        verifyFingerprint(archived, version.fingerprint());
        inspector.assertReadable(archived, file.format());

        String backupRelative = ".humite-versions/" + file.id() + "/restore-backup-" + operation.id() + "-" + current.getFileName();
        Path backup = internal(rootPath(root), backupRelative);
        Files.createDirectories(backup.getParent());
        copyAndForce(current, backup);
        versions.create(file.id(), root.id(), backupRelative, file.relativePath(), operation.expectedFingerprint(),
                Files.size(backup), "RESTORE_VERSION_BACKUP", operation.requestedBy(),
                OffsetDateTime.now().plus(properties.retention().fileVersions()));

        Path temporary = current.resolveSibling(".humite-restore-" + operation.id() + ".tmp");
        try {
            copyAndForce(archived, temporary);
            inspector.assertReadable(temporary, file.format());
            moveReplacingWithAtomicFallback(temporary, current);
        } catch (Exception exception) {
            Files.deleteIfExists(temporary);
            throw exception;
        }
        try {
            var attributes = Files.readAttributes(current, BasicFileAttributes.class);
            books.updateFileLocation(file.id(), root.id(), file.relativePath(), normalized(file.relativePath()), version.fingerprint(),
                    attributes.size(), attributes.lastModifiedTime().toInstant().atOffset(ZoneOffset.UTC));
            versions.markRestored(version.id());
            return version.fingerprint();
        } catch (Exception exception) {
            Path rollback = current.resolveSibling(".humite-restore-rollback-" + operation.id() + ".tmp");
            Files.deleteIfExists(rollback);
            copyAndForce(backup, rollback);
            inspector.assertReadable(rollback, file.format());
            moveReplacingWithAtomicFallback(rollback, current);
            var attributes = Files.readAttributes(current, BasicFileAttributes.class);
            books.updateFileLocation(file.id(), root.id(), file.relativePath(), normalized(file.relativePath()),
                    operation.expectedFingerprint(), attributes.size(),
                    attributes.lastModifiedTime().toInstant().atOffset(ZoneOffset.UTC));
            throw new OperationFailure("VERSION_RESTORE_ROLLED_BACK", "file_op.error.version_restore_rolled_back", exception);
        }
    }

    private String purge(ExecutionRecord operation, BookFile file) throws IOException {
        var entry = recycleBin.find(operation.recycleBinEntryId())
                .orElseThrow(() -> new OperationFailure("RECYCLE_ENTRY_MISSING", "file_op.error.recycle_entry_missing"));
        if (!entry.active()) throw new OperationFailure("RECYCLE_ENTRY_INACTIVE", "file_op.error.recycle_entry_inactive");
        LibraryRoot root = root(entry.libraryRootId());
        Path source = internal(rootPath(root), entry.trashPath());
        verifyFingerprint(source, entry.fingerprint());
        Files.delete(source);
        recycleBin.markPurged(entry.id());
        books.updateFileStatus(file.id(), BookFileStatus.DELETED);
        return entry.fingerprint();
    }

    private String writeMetadata(ExecutionRecord operation, BookFile file) throws IOException {
        LibraryRoot root = root(file.libraryRootId());
        pathPolicy.requireNoSymbolicLinks(rootPath(root), file.relativePath());
        Path source = pathPolicy.resolveExisting(rootPath(root), file.relativePath());
        verifyFingerprint(source, operation.expectedFingerprint());
        operations.updateStage(operation.id(), "PREPARING_OVERWRITE");
        var result = metadataWriter.write(operation.id(), file, root, source, operation.requestedBy());
        try {
            var attributes = Files.readAttributes(source, BasicFileAttributes.class);
            books.updateFileLocation(file.id(), root.id(), file.relativePath(), normalized(file.relativePath()), result.fingerprint(),
                    attributes.size(), attributes.lastModifiedTime().toInstant().atOffset(ZoneOffset.UTC));
            return result.fingerprint();
        } catch (Exception exception) {
            metadataWriter.restoreOriginal(operation.id(), file, root, source, result);
            throw new OperationFailure("METADATA_WRITE_ROLLED_BACK", "file_op.error.metadata_write_rolled_back", exception);
        }
    }

    // 写租约需等待读租约释放；等待有截止时间，避免无限阻塞任务。
    // Write-lease acquisition waits for readers with a deadline so tasks cannot wait indefinitely.
    private FileLeaseRepository.Lease waitForWriteLease(UUID fileId, UUID operationId) {
        long deadline = System.nanoTime() + properties.fileLeaseTimeout().toNanos();
        while (System.nanoTime() < deadline) {
            var lease = leases.tryAcquireWrite(fileId, "operation:" + operationId, properties.fileLeaseTimeout().plusSeconds(30));
            if (lease.isPresent()) return lease.get();
            try {
                Thread.sleep(200);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new OperationFailure("OPERATION_INTERRUPTED", "file_op.error.operation_interrupted", interrupted);
            }
        }
        throw new OperationFailure("ACTIVE_LEASE_TIMEOUT", "file_op.error.active_lease_timeout");
    }

    private void moveReplacingWithAtomicFallback(Path source, Path target) throws IOException {
        try {
            Files.move(source, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException unsupported) {
            Files.move(source, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static String bookFileIdString(UUID bookFileId) {
        return bookFileId == null ? null : bookFileId.toString();
    }

    private void verifyFingerprint(Path path, String expected) throws IOException {
        if (!fingerprints.sha256(path).equals(expected)) {
            throw new OperationFailure("SOURCE_CHANGED", "file_op.error.fingerprint_mismatch");
        }
    }

    private void copyAndForce(Path source, Path target) throws IOException {
        try (FileChannel input = FileChannel.open(source, StandardOpenOption.READ);
             FileChannel output = FileChannel.open(target, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
            long position = 0;
            while (position < input.size()) {
                long transferred = input.transferTo(position, Math.min(16L * 1024 * 1024, input.size() - position), output);
                if (transferred <= 0) throw new IOException(messages.get("file_op.error.copy_stalled"));
                position += transferred;
            }
            output.force(true);
        }
    }

    // 这里使用普通 Files.move；不要仅凭阶段名 ATOMIC_MOVE 宣称原子移动保证。
    // This uses plain Files.move; an ATOMIC_MOVE stage label alone does not guarantee an atomic move.
    private void moveWithoutOverwrite(Path source, Path target) throws IOException {
        if (!pathPolicy.isCaseOnlyRename(source, target)) {
            Files.move(source, target);
            return;
        }
        // macOS may treat a direct case-only move as a no-op; use a unique intermediate name.
        Path temporary = source.resolveSibling(".humite-rename-" + UUID.randomUUID() + ".tmp");
        Files.move(source, temporary);
        try {
            Files.move(temporary, target);
        } catch (IOException failure) {
            Files.move(temporary, source);
            throw failure;
        }
    }

    private LibraryRoot root(UUID id) {
        return roots.findById(id).orElseThrow(() -> new OperationFailure("ROOT_MISSING", "file_op.error.root_missing"));
    }

    private Path rootPath(LibraryRoot root) {
        return Path.of(root.canonicalPath() == null ? root.configuredPath() : root.canonicalPath());
    }

    private Path internal(Path root, String relative) throws IOException {
        Path canonical = root.toRealPath();
        Path result = canonical.resolve(relative).normalize();
        if (!result.startsWith(canonical)) {
            throw new OperationFailure("UNSAFE_INTERNAL_PATH", "file_op.error.unsafe_internal_path");
        }
        if (Files.exists(result, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            if (Files.isSymbolicLink(result)) {
                throw new OperationFailure("UNSAFE_INTERNAL_PATH", "file_op.error.unsafe_internal_symlink");
            }
            Path real = result.toRealPath();
            if (!real.startsWith(canonical)) {
                throw new OperationFailure("UNSAFE_INTERNAL_PATH", "file_op.error.unsafe_internal_path");
            }
            return real;
        }
        Path parent = result.getParent();
        while (parent != null && !Files.exists(parent, java.nio.file.LinkOption.NOFOLLOW_LINKS)) parent = parent.getParent();
        if (parent == null || Files.isSymbolicLink(parent) || !parent.toRealPath().startsWith(canonical)) {
            throw new OperationFailure("UNSAFE_INTERNAL_PATH", "file_op.error.unsafe_internal_dir");
        }
        return result;
    }

    private String relativeDisplay(String display, String rootName) {
        if (display == null) throw new OperationFailure("TARGET_REQUIRED", "file_op.error.target_required");
        String prefix = rootName + "/";
        return display.startsWith(prefix) ? display.substring(prefix.length()) : display;
    }

    private String normalized(String relative) {
        return relative.replace('\\', '/').toLowerCase(java.util.Locale.ROOT);
    }

    private Locale resolveExecutionLocale(ExecutionRecord operation) {
        Locale activeFilter = HumiteLocaleFilter.activeLocale();
        if (activeFilter != null) {
            return toSupportedLocale(activeFilter);
        }
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes) {
            return messages.currentLocale();
        }
        LocaleContext context = LocaleContextHolder.getLocaleContext();
        if (context != null && context.getLocale() != null) {
            return toSupportedLocale(context.getLocale());
        }
        if (users != null && operation != null && operation.requestedBy() != null) {
            try {
                var user = users.findById(operation.requestedBy());
                if (user.isPresent()) {
                    Locale userLocale = RequestLocaleResolver.normalizeCanonicalTag(user.get().preferredLanguage());
                    if (userLocale != null) {
                        return userLocale;
                    }
                }
            } catch (RuntimeException ignored) {
                // Fail open to site default.
            }
        }
        if (siteSettings != null) {
            try {
                SiteSettingsService.Settings current = siteSettings.current();
                if (current != null) {
                    Locale siteLocale = RequestLocaleResolver.normalizeCanonicalTag(current.defaultLanguage());
                    if (siteLocale != null) {
                        return siteLocale;
                    }
                }
            } catch (RuntimeException ignored) {
                // Fail open to zh-CN.
            }
        }
        return RequestLocaleResolver.ZH_CN;
    }

    private static Locale toSupportedLocale(Locale locale) {
        if (locale != null && RequestLocaleResolver.EN.getLanguage().equalsIgnoreCase(locale.getLanguage())) {
            return RequestLocaleResolver.EN;
        }
        return RequestLocaleResolver.ZH_CN;
    }

    private String safeMessage(Exception exception, Locale locale) {
        if (exception instanceof OperationFailure failure && failure.messageKey != null) {
            return messages.get(locale, failure.messageKey, failure.messageArgs);
        }
        if (exception instanceof ApiException api && api.messageKey() != null) {
            return messages.get(locale, api.messageKey(), api.messageArgs());
        }
        String message = exception.getMessage();
        return message == null ? exception.getClass().getSimpleName() : message.substring(0, Math.min(message.length(), 2000));
    }

    private static final class OperationFailure extends RuntimeException {
        private final String code;
        private final String messageKey;
        private final Object[] messageArgs;

        private OperationFailure(String code, String messageKey) {
            this(code, messageKey, (Throwable) null);
        }

        private OperationFailure(String code, String messageKey, Throwable cause) {
            super(HumiteMessages.defaultInstance().get(messageKey), cause);
            this.code = code;
            this.messageKey = messageKey;
            this.messageArgs = new Object[0];
        }
    }
}
