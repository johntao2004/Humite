package com.elexvx.humite.filemanagement;

import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookMetadataRepository;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.ingestion.LibraryRoot;
import java.io.IOException;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

// 元数据写回前把原文件登记到持久版本库；该版本同时作为跨文件与数据库事务的补偿快照。
// Persist the original file as a managed version before writeback; it also compensates failures across file and database changes.
@Service
public class MetadataWriteService {
    private final BookMetadataRepository metadataRepository;
    private final FileFingerprints fingerprints;
    private final FileInspector inspector;
    private final EpubMetadataWriter epubWriter;
    private final PdfMetadataWriter pdfWriter;
    private final FileVersionRepository versions;
    private final HumiteProperties properties;
    private final HumiteMessages messages;

    public MetadataWriteService(BookMetadataRepository metadataRepository, FileFingerprints fingerprints,
                                FileInspector inspector, EpubMetadataWriter epubWriter, PdfMetadataWriter pdfWriter,
                                FileVersionRepository versions, HumiteProperties properties) {
        this(metadataRepository, fingerprints, inspector, epubWriter, pdfWriter, versions, properties, (HumiteMessages) null);
    }

    @Autowired
    public MetadataWriteService(BookMetadataRepository metadataRepository, FileFingerprints fingerprints,
                                FileInspector inspector, EpubMetadataWriter epubWriter, PdfMetadataWriter pdfWriter,
                                FileVersionRepository versions, HumiteProperties properties,
                                ObjectProvider<HumiteMessages> messagesProvider) {
        this(metadataRepository, fingerprints, inspector, epubWriter, pdfWriter, versions, properties,
                messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    private MetadataWriteService(BookMetadataRepository metadataRepository, FileFingerprints fingerprints,
                                 FileInspector inspector, EpubMetadataWriter epubWriter, PdfMetadataWriter pdfWriter,
                                 FileVersionRepository versions, HumiteProperties properties, HumiteMessages messages) {
        this.metadataRepository = metadataRepository;
        this.fingerprints = fingerprints;
        this.inspector = inspector;
        this.epubWriter = epubWriter;
        this.pdfWriter = pdfWriter;
        this.versions = versions;
        this.properties = properties;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    // 写临时文件、验证可读并刷盘后才替换原文件；调用方数据库更新失败时仍可恢复快照。
    // Replace the original only after validating and flushing the temporary file; callers can restore the snapshot if catalog updates fail.
    public WriteResult write(UUID operationId, BookFile file, LibraryRoot root, Path source, UUID actorId) throws IOException {
        var inspection = inspector.inspect(source, file.format());
        if (!inspection.parseable() || inspection.encrypted() || inspection.drmProtected() || inspection.digitallySigned()) {
            throw new IOException(messages.get("error.metadata_write.protected"));
        }
        var metadata = metadataRepository.find(file.bookId()).orElseThrow();
        Path rootPath = Path.of(root.canonicalPath() == null ? root.configuredPath() : root.canonicalPath()).toRealPath();
        Path canonicalSource = source.toRealPath();
        if (!canonicalSource.startsWith(rootPath) || Files.isSymbolicLink(source)) {
            throw new IOException(messages.get("error.metadata_write.source_unsafe"));
        }

        Path archive = versionPath(rootPath, file.id(), operationId);
        createVersionDirectory(rootPath, archive.getParent());
        Path snapshot = archive.resolveSibling(".metadata-" + operationId + "-" + UUID.randomUUID() + ".snapshot");
        String originalFingerprint;
        boolean snapshotReserved = false;
        boolean archiveCreated = false;
        try {
            if (Files.exists(snapshot, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                throw new IOException(messages.get("error.metadata_write.snapshot_exists"));
            }
            snapshotReserved = true;
            Files.copy(canonicalSource, snapshot, StandardCopyOption.COPY_ATTRIBUTES);
            force(snapshot);
            originalFingerprint = fingerprints.sha256(snapshot);
            if (!originalFingerprint.equals(file.fingerprint()) || !fingerprints.sha256(canonicalSource).equals(originalFingerprint)) {
                throw new IOException(messages.get("error.metadata_write.source_changed"));
            }
            // A duplicate operation must never replace or remove the prior managed version.
            Files.move(snapshot, archive);
            snapshotReserved = false;
            archiveCreated = true;
            versions.create(file.id(), root.id(), rootPath.relativize(archive).toString().replace('\\', '/'),
                    file.relativePath(), originalFingerprint, Files.size(archive), "METADATA_WRITE", actorId,
                    OffsetDateTime.now().plus(properties.retention().fileVersions()));
        } catch (Exception exception) {
            if (snapshotReserved) Files.deleteIfExists(snapshot);
            if (archiveCreated) Files.deleteIfExists(archive);
            if (exception instanceof IOException io) throw io;
            throw new IOException(messages.get("error.metadata_write.version_create_failed"), exception);
        }

        Path temporary = source.resolveSibling(".humite-" + operationId + ".tmp");
        boolean replaced = false;
        try {
            Files.deleteIfExists(temporary);
            if (file.format() == BookFormat.EPUB) epubWriter.write(source, temporary, metadata, rootPath);
            else pdfWriter.write(source, temporary, metadata);
            inspector.assertReadable(temporary, file.format());
            force(temporary);
            String resultingFingerprint = fingerprints.sha256(temporary);
            if (!fingerprints.sha256(canonicalSource).equals(originalFingerprint)) {
                throw new IOException(messages.get("error.metadata_write.source_changed_during_write"));
            }
            Files.move(temporary, source, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            replaced = true;
            force(source);
            return new WriteResult(resultingFingerprint, originalFingerprint, archive);
        } catch (Exception exception) {
            Files.deleteIfExists(temporary);
            if (replaced) restoreSnapshot(operationId, file, rootPath, source, archive, originalFingerprint);
            if (exception instanceof IOException io) throw io;
            throw new IOException(messages.get("error.metadata_write.failed"), exception);
        }
    }

    public void restoreOriginal(UUID operationId, BookFile file, LibraryRoot root, Path source, WriteResult result)
            throws IOException {
        Path rootPath = Path.of(root.canonicalPath() == null ? root.configuredPath() : root.canonicalPath()).toRealPath();
        restoreSnapshot(operationId, file, rootPath, source, result.versionPath(), result.originalFingerprint());
    }

    private void restoreSnapshot(UUID operationId, BookFile file, Path rootPath, Path source, Path rollback,
                                 String originalFingerprint) throws IOException {
        Path candidate = rollback.normalize();
        if (!candidate.startsWith(rootPath) || Files.isSymbolicLink(candidate) || !Files.isRegularFile(candidate)) {
            throw new IOException(messages.get("error.metadata_write.rollback_missing"));
        }
        candidate = candidate.toRealPath();
        if (!candidate.startsWith(rootPath) || !fingerprints.sha256(candidate).equals(originalFingerprint)) {
            throw new IOException(messages.get("error.metadata_write.rollback_verify_failed"));
        }
        Path temporary = source.resolveSibling(".humite-rollback-" + operationId + ".tmp");
        Files.deleteIfExists(temporary);
        try {
            Files.copy(candidate, temporary, StandardCopyOption.COPY_ATTRIBUTES);
            force(temporary);
            inspector.assertReadable(temporary, file.format());
            Files.move(temporary, source, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            force(source);
        } finally {
            Files.deleteIfExists(temporary);
        }
    }

    private Path versionPath(Path rootPath, UUID fileId, UUID operationId) throws IOException {
        Path relative = Path.of(".humite-versions", fileId.toString(), "metadata-" + operationId + ".version");
        Path archive = rootPath.resolve(relative).normalize();
        if (!archive.startsWith(rootPath)) throw new IOException(messages.get("error.metadata_write.version_outside_root"));
        Path current = rootPath;
        for (Path segment : relative) {
            current = current.resolve(segment);
            if (Files.isSymbolicLink(current)) throw new IOException(messages.get("error.metadata_write.version_symlink"));
        }
        return archive;
    }

    private void createVersionDirectory(Path rootPath, Path directory) throws IOException {
        if (!directory.normalize().startsWith(rootPath)) {
            throw new IOException(messages.get("error.metadata_write.version_dir_outside_root"));
        }
        Path current = rootPath;
        for (Path segment : rootPath.relativize(directory)) {
            current = current.resolve(segment);
            if (Files.isSymbolicLink(current)) throw new IOException(messages.get("error.metadata_write.version_dir_symlink"));
            if (!Files.exists(current, java.nio.file.LinkOption.NOFOLLOW_LINKS)) Files.createDirectory(current);
            if (Files.isSymbolicLink(current) || !current.toRealPath().startsWith(rootPath)) {
                throw new IOException(messages.get("error.metadata_write.version_dir_unsafe"));
            }
        }
    }

    private void force(Path file) throws IOException {
        try (FileChannel channel = FileChannel.open(file, StandardOpenOption.WRITE)) {
            channel.force(true);
        }
    }

    public record WriteResult(String fingerprint, String originalFingerprint, Path versionPath) {}
}
