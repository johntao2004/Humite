package com.elexvx.humite.catalog;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.filemanagement.FileFingerprints;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.UserRepository;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.Principal;
import java.util.Iterator;
import java.util.UUID;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
// 规范化自定义封面并登记资源；重置撤销自定义引用并触发待清理处理。
// Normalizes custom covers and registers assets; reset retires custom references and triggers cleanup handling.
public class BookCoverService {
    private final BookRepository books;
    private final BookCoverRepository covers;
    private final LibraryRootRepository roots;
    private final UserRepository users;
    private final FileFingerprints fingerprints;
    private final HumiteProperties properties;
    private final AuditService audit;

    public BookCoverService(BookRepository books, BookCoverRepository covers, LibraryRootRepository roots,
                            UserRepository users, FileFingerprints fingerprints, HumiteProperties properties, AuditService audit) {
        this.books = books;
        this.covers = covers;
        this.roots = roots;
        this.users = users;
        this.fingerprints = fingerprints;
        this.properties = properties;
        this.audit = audit;
    }

    public void upload(UUID bookId, byte[] input, Principal principal) {
        UUID actor = users.findByUsername(principal.getName()).orElseThrow().id();
        var file = books.findPreferredFile(bookId).orElseThrow(() -> ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found"));
        LibraryRoot root = roots.findById(file.libraryRootId()).orElseThrow();
        if (root.status() != LibraryRoot.RootStatus.ONLINE || !root.canWrite()) {
            throw ApiException.localizedConflict("ROOT_READ_ONLY", "error.cover.root_read_only");
        }
        byte[] jpeg = normalize(input);
        Path temporary = null;
        try {
            Path rootPath = Path.of(root.canonicalPath() == null ? root.configuredPath() : root.canonicalPath()).toRealPath();
            Path directory = safeDirectories(rootPath, rootPath.resolve(".humite-assets/covers/" + bookId));
            temporary = directory.resolve(".cover-" + UUID.randomUUID() + ".tmp");
            try (FileChannel channel = FileChannel.open(temporary, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                channel.write(ByteBuffer.wrap(jpeg));
                channel.force(true);
            }
            String fingerprint = fingerprints.sha256(temporary);
            Path target = directory.resolve(fingerprint.replace("sha256:", "") + ".jpg");
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
                if (Files.isSymbolicLink(target) || !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)
                        || !fingerprint.equals(fingerprints.sha256(target))) {
                    throw new CoverProcessingException("error.cover.target_conflict");
                }
                Files.delete(temporary);
            } else {
                Files.move(temporary, target);
            }
            covers.activate(bookId, root.id(), rootPath.relativize(target).toString().replace('\\', '/'), fingerprint,
                    800, 1200, actor);
            audit.record(actor, "BOOK_COVER_CHANGED", "BOOK", bookId.toString(), null,
                    rootPath.relativize(target).toString(), null, fingerprint, "SUCCEEDED", "{}");
        } catch (CoverProcessingException exception) {
            throw ApiException.localizedBadRequest("COVER_SAVE_FAILED", exception.messageKey());
        } catch (Exception exception) {
            throw ApiException.localizedBadRequest("COVER_SAVE_FAILED", "error.cover.processing_failed");
        } finally {
            if (temporary != null) {
                try {
                    Files.deleteIfExists(temporary);
                } catch (Exception ignored) {
                    // Best-effort temporary cleanup.
                }
            }
        }
    }

    public void reset(UUID bookId, Principal principal) {
        UUID actor = users.findByUsername(principal.getName()).orElseThrow().id();
        books.findPreferredFile(bookId).orElseThrow(() -> ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found"));
        covers.reset(bookId);
        audit.record(actor, "BOOK_COVER_RESET", "BOOK", bookId.toString(), null, null, null, null, "SUCCEEDED", "{}");
    }

    private byte[] normalize(byte[] bytes) {
        if (bytes == null || bytes.length == 0 || bytes.length > properties.upload().maxCoverSize()) {
            throw ApiException.localized(HttpStatus.PAYLOAD_TOO_LARGE, "COVER_SIZE_LIMIT", "error.cover.size_limit");
        }
        try (ImageInputStream stream = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            Iterator<ImageReader> readers = stream == null ? java.util.Collections.emptyIterator() : ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) {
                throw new CoverProcessingException("error.cover.unsupported_or_too_large");
            }
            ImageReader reader = readers.next();
            BufferedImage source;
            try {
                reader.setInput(stream);
                int sourceWidth = reader.getWidth(0);
                int sourceHeight = reader.getHeight(0);
                if (sourceWidth <= 0 || sourceHeight <= 0
                        || sourceWidth > 12_000 || sourceHeight > 12_000
                        || (long) sourceWidth * sourceHeight > 80_000_000L) {
                    throw new CoverProcessingException("error.cover.unsupported_or_too_large");
                }
                source = reader.read(0);
            } finally {
                reader.dispose();
            }
            if (source == null) {
                throw new CoverProcessingException("error.cover.unsupported_or_too_large");
            }
            double ratio = 2.0 / 3.0;
            int width = source.getWidth(); int height = source.getHeight();
            if ((double) width / height > ratio) width = (int) Math.round(height * ratio); else height = (int) Math.round(width / ratio);
            BufferedImage target = new BufferedImage(800, 1200, BufferedImage.TYPE_INT_RGB);
            Graphics2D graphics = target.createGraphics();
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
            graphics.drawImage(source, 0, 0, 800, 1200, (source.getWidth() - width) / 2, (source.getHeight() - height) / 2,
                    (source.getWidth() + width) / 2, (source.getHeight() + height) / 2, null);
            graphics.dispose();
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            ImageIO.write(target, "JPEG", output);
            return output.toByteArray();
        } catch (ApiException exception) {
            throw exception;
        } catch (CoverProcessingException exception) {
            throw ApiException.localizedBadRequest("INVALID_COVER", exception.messageKey());
        } catch (Exception exception) {
            throw ApiException.localizedBadRequest("INVALID_COVER", "error.cover.processing_failed");
        }
    }

    private Path safeDirectories(Path root, Path target) throws Exception {
        Path current = root;
        for (Path segment : root.relativize(target.normalize())) {
            current = current.resolve(segment);
            if (Files.exists(current, LinkOption.NOFOLLOW_LINKS)) {
                if (Files.isSymbolicLink(current) || !Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) {
                    throw new CoverProcessingException("error.cover.unsafe_dir");
                }
            } else Files.createDirectory(current);
            if (!current.toRealPath().startsWith(root)) {
                throw new CoverProcessingException("error.cover.dir_outside_root");
            }
        }
        return current;
    }

    private static final class CoverProcessingException extends RuntimeException {
        private final String messageKey;

        CoverProcessingException(String messageKey) {
            super(HumiteMessages.defaultInstance().get(messageKey));
            this.messageKey = messageKey;
        }

        String messageKey() {
            return messageKey;
        }
    }
}
