package com.elexvx.humite.reading;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.users.UserRepository;
import jakarta.annotation.PostConstruct;
import java.awt.Font;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.Principal;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
// 流式接收字体，校验大小、签名及指纹，未完成上传的字体不可启用。
// Streams fonts with size, signature and fingerprint checks; incomplete uploads cannot be enabled.
public class ReaderFontService {
    private final ReaderFontRepository fonts;
    private final UserRepository users;
    private final HumiteProperties properties;
    private final AuditService audit;
    private final HumiteMessages messages;
    private Path root;

    public ReaderFontService(ReaderFontRepository fonts, UserRepository users, HumiteProperties properties, AuditService audit) {
        this(fonts, users, properties, audit, (HumiteMessages) null);
    }

    @Autowired
    public ReaderFontService(ReaderFontRepository fonts, UserRepository users, HumiteProperties properties,
                             AuditService audit, ObjectProvider<HumiteMessages> messagesProvider) {
        this(fonts, users, properties, audit, messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    ReaderFontService(ReaderFontRepository fonts, UserRepository users, HumiteProperties properties,
                      AuditService audit, HumiteMessages messages) {
        this.fonts = fonts;
        this.users = users;
        this.properties = properties;
        this.audit = audit;
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
    }

    @PostConstruct
    void prepareStorage() {
        root = Path.of(properties.fonts().storagePath()).toAbsolutePath().normalize();
        try {
            ensureDirectory(root);
            ensureDirectory(root.resolve("staging"));
            ensureDirectory(root.resolve("content"));
        } catch (IOException exception) {
            throw new IllegalStateException(messages.get("error.font.storage_unavailable"), exception);
        }
    }

    public List<ReaderFontView> list(boolean includeDisabled) {
        return fonts.findAll(includeDisabled).stream().map(this::view).toList();
    }

    public ReaderFontView create(String displayName, String kind, String filename, long sizeBytes, String licenseNote, Principal principal) {
        UUID actor = actor(principal);
        Format format = format(filename);
        if (sizeBytes <= 0 || sizeBytes > properties.fonts().maxFileSize()) {
            throw ApiException.localized(HttpStatus.PAYLOAD_TOO_LARGE, "FONT_SIZE_LIMIT", "error.font.size_limit");
        }
        String normalizedName = cleanName(displayName, filename);
        String normalizedKind = normalizeKind(kind);
        UUID id = UUID.randomUUID();
        String stagingPath = "staging/" + id + ".part";
        ReaderFontRepository.ReaderFont created = fonts.create(id, normalizedName, normalizedName, normalizedKind,
                format.name(), format.mimeType(), sizeBytes, "pending:" + id, stagingPath, cleanLicense(licenseNote), actor);
        audit.record(actor, "READER_FONT_UPLOAD_STARTED", "READER_FONT", id.toString(), filename, stagingPath,
                null, null, "SUCCEEDED", "{\"format\":\"" + format.name() + "\"}");
        return view(created);
    }

    public ReaderFontView receive(UUID id, long contentLength, InputStream input, Principal principal) throws IOException {
        UUID actor = actor(principal);
        ReaderFontRepository.ReaderFont font = fonts.findById(id)
                .orElseThrow(() -> ApiException.localizedNotFound("FONT_NOT_FOUND", "error.font.upload_session_not_found"));
        if (font.contentPath() != null) return view(fonts.findById(id).orElseThrow());
        if (contentLength >= 0 && contentLength != font.sizeBytes()) {
            throw ApiException.localizedBadRequest("FONT_LENGTH_MISMATCH", "error.font.length_mismatch");
        }
        Path staging = safeChild(root, font.stagingPath());
        Path target = null;
        try {
            Files.deleteIfExists(staging);
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[1024 * 1024];
            byte[] signature = new byte[12];
            int signatureLength = 0;
            long written = 0;
            ensureDirectory(staging.getParent());
            try (FileChannel channel = FileChannel.open(staging, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
                int read;
                while ((read = input.read(buffer)) >= 0) {
                    if (read == 0) continue;
                    written += read;
                    if (written > font.sizeBytes() || written > properties.fonts().maxFileSize()) {
                        throw new FontUploadException("error.font.upload_exceeds_declared");
                    }
                    if (signatureLength < signature.length) {
                        int copied = Math.min(signature.length - signatureLength, read);
                        System.arraycopy(buffer, 0, signature, signatureLength, copied);
                        signatureLength += copied;
                    }
                    digest.update(buffer, 0, read);
                    ByteBuffer bytes = ByteBuffer.wrap(buffer, 0, read);
                    while (bytes.hasRemaining()) channel.write(bytes);
                }
                channel.force(true);
            }
            if (written != font.sizeBytes()) throw new FontUploadException("error.font.upload_incomplete");
            Format format = Format.valueOf(font.format());
            validateSignature(format, signature, signatureLength);
            String fingerprint = "sha256:" + HexFormat.of().formatHex(digest.digest());
            var duplicate = fonts.findByFingerprint(fingerprint);
            if (duplicate.isPresent() && !duplicate.get().id().equals(id) && duplicate.get().contentPath() != null) {
                Files.deleteIfExists(staging);
                fonts.delete(id);
                audit.record(actor, "READER_FONT_UPLOAD_DEDUPLICATED", "READER_FONT", duplicate.get().id().toString(), font.displayName(), duplicate.get().contentPath(), null, fingerprint, "SUCCEEDED", "{}");
                return view(duplicate.get());
            }
            target = safeChild(root, "content/" + fingerprint.substring("sha256:".length()) + "." + format.extension());
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
                if (Files.isSymbolicLink(target) || !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) {
                    throw new FontUploadException("error.font.target_unsafe");
                }
                if (!fingerprint.equals(fileFingerprint(target))) {
                    throw new FontUploadException("error.font.target_fingerprint_conflict");
                }
                Files.deleteIfExists(staging);
            } else {
                try {
                    Files.move(staging, target, StandardCopyOption.ATOMIC_MOVE);
                } catch (java.nio.file.AtomicMoveNotSupportedException unsupported) {
                    Files.move(staging, target);
                }
            }
            String familyName = internalFamilyName(target, format, font.familyName());
            fonts.received(id, written, fingerprint, root.relativize(target).toString().replace('\\', '/'), familyName);
            audit.record(actor, "READER_FONT_UPLOADED", "READER_FONT", id.toString(), font.displayName(), root.relativize(target).toString(), null, fingerprint, "SUCCEEDED", "{\"sizeBytes\":" + written + "}");
            return view(fonts.findById(id).orElseThrow());
        } catch (ApiException exception) {
            deleteQuietly(staging);
            throw exception;
        } catch (FontUploadException exception) {
            deleteQuietly(staging);
            audit.record(actor, "READER_FONT_UPLOADED", "READER_FONT", id.toString(), font.displayName(), font.stagingPath(), null, null, "FAILED", "{}");
            throw ApiException.localizedBadRequest("FONT_UPLOAD_FAILED", exception.messageKey());
        } catch (Exception exception) {
            deleteQuietly(staging);
            audit.record(actor, "READER_FONT_UPLOADED", "READER_FONT", id.toString(), font.displayName(), font.stagingPath(), null, null, "FAILED", "{}");
            throw ApiException.localizedBadRequest("FONT_UPLOAD_FAILED", "error.font.upload_failed");
        }
    }

    public ReaderFontView setStatus(UUID id, String status, Principal principal) {
        UUID actor = actor(principal);
        String normalized = "ENABLED".equals(status) || "DISABLED".equals(status) ? status : "";
        if (normalized.isEmpty()) throw ApiException.localizedBadRequest("FONT_STATUS_INVALID", "error.font.status_invalid");
        ReaderFontRepository.ReaderFont current = fonts.findById(id)
                .orElseThrow(() -> ApiException.localizedNotFound("FONT_NOT_FOUND", "error.font.not_found"));
        if ("ENABLED".equals(normalized) && current.contentPath() == null) {
            throw ApiException.localizedConflict("FONT_NOT_READY", "error.font.not_ready");
        }
        ReaderFontRepository.ReaderFont updated = fonts.setStatus(id, normalized);
        audit.record(actor, "ENABLED".equals(normalized) ? "READER_FONT_ENABLED" : "READER_FONT_DISABLED", "READER_FONT", id.toString(), current.displayName(), current.contentPath(), current.fingerprint(), updated.fingerprint(), "SUCCEEDED", "{}");
        return view(updated);
    }

    @Scheduled(fixedDelay = 60 * 60 * 1000L)
    public void cleanupStaleUploads() {
        if (root == null) return;
        fonts.findStagingBefore(java.time.OffsetDateTime.now().minusHours(24)).forEach(font -> {
            try {
                deleteQuietly(safeChild(root, font.stagingPath()));
                fonts.delete(font.id());
            } catch (RuntimeException ignored) {
                // 过期会话清理失败可留待后续任务重试同一路径。
                // A stale session is best-effort cleanup; a future run retries the exact path.
            }
        });
    }

    public FontContent content(UUID id) {
        ReaderFontRepository.ReaderFont font = fonts.findEnabledById(id)
                .orElseThrow(() -> ApiException.localizedNotFound("FONT_NOT_FOUND", "error.font.unavailable"));
        Path path = safeChild(root, font.contentPath());
        try {
            if (Files.isSymbolicLink(path) || !Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)
                    || !font.fingerprint().equals(fileFingerprint(path))) {
                throw new IOException(messages.get("error.font.file_unavailable"));
            }
            return new FontContent(new FileSystemResource(path), font.mimeType());
        } catch (IOException exception) {
            throw ApiException.localizedNotFound("FONT_NOT_FOUND", "error.font.file_unavailable");
        }
    }

    private ReaderFontView view(ReaderFontRepository.ReaderFont font) {
        return new ReaderFontView(font.id(), font.displayName(), font.familyName(), font.kind(), font.source(), font.status(), font.format(),
                font.contentPath() == null ? null : "/api/v1/reader-fonts/" + font.id() + "/content", font.licenseNote(), font.createdAt());
    }

    private UUID actor(Principal principal) {
        return users.findByUsername(principal.getName()).orElseThrow().id();
    }

    private String normalizeKind(String value) {
        if (!"SERIF".equals(value) && !"SANS".equals(value)) {
            throw ApiException.localizedBadRequest("FONT_KIND_INVALID", "error.font.kind_invalid");
        }
        return value;
    }

    private String cleanName(String value, String filename) {
        String fallback = basename(filename).replaceFirst("\\.[^.]+$", "");
        String result = value == null || value.isBlank() ? fallback : value.strip();
        if (result.isEmpty() || result.length() > 160) {
            throw ApiException.localizedBadRequest("FONT_NAME_INVALID", "error.font.name_invalid");
        }
        return result;
    }

    private String cleanLicense(String value) {
        if (value == null || value.isBlank()) return null;
        String result = value.strip();
        if (result.length() > 2000) {
            throw ApiException.localizedBadRequest("FONT_LICENSE_INVALID", "error.font.license_invalid");
        }
        return result;
    }

    private String basename(String filename) {
        if (filename == null || filename.isBlank()) {
            throw ApiException.localizedBadRequest("FONT_FILENAME_INVALID", "error.font.filename_blank");
        }
        String normalized = filename.replace('\\', '/');
        String value = normalized.substring(normalized.lastIndexOf('/') + 1).strip();
        if (value.isEmpty() || value.contains("..")) {
            throw ApiException.localizedBadRequest("FONT_FILENAME_INVALID", "error.font.filename_invalid");
        }
        return value;
    }

    private Format format(String filename) {
        String extension = basename(filename).substring(basename(filename).lastIndexOf('.') + 1).toUpperCase(Locale.ROOT);
        try {
            return Format.valueOf(extension);
        } catch (IllegalArgumentException exception) {
            throw ApiException.localizedBadRequest("FONT_FORMAT_UNSUPPORTED", "error.font.format_unsupported");
        }
    }

    private void validateSignature(Format format, byte[] signature, int length) {
        String magic = new String(signature, 0, Math.min(4, length), java.nio.charset.StandardCharsets.US_ASCII);
        boolean valid = switch (format) {
            case WOFF2 -> "wOF2".equals(magic);
            case WOFF -> "wOFF".equals(magic);
            case OTF -> "OTTO".equals(magic) || startsWith(signature, length, new byte[]{0, 1, 0, 0});
            case TTF -> startsWith(signature, length, new byte[]{0, 1, 0, 0}) || "true".equals(magic) || "typ1".equals(magic);
        };
        if (!valid) throw ApiException.localizedBadRequest("FONT_SIGNATURE_INVALID", "error.font.signature_invalid");
    }

    private boolean startsWith(byte[] input, int length, byte[] expected) {
        if (length < expected.length) return false;
        for (int index = 0; index < expected.length; index += 1) if (input[index] != expected[index]) return false;
        return true;
    }

    private String internalFamilyName(Path path, Format format, String fallback) {
        if (format == Format.WOFF || format == Format.WOFF2) return fallback;
        try {
            Font font = Font.createFont(Font.TRUETYPE_FONT, path.toFile());
            Locale targetLocale = messages.currentLocale();
            String name = font.getFamily(targetLocale);
            if ((name == null || name.isBlank()) && !Locale.ENGLISH.getLanguage().equalsIgnoreCase(targetLocale.getLanguage())) {
                name = font.getFamily(Locale.ENGLISH);
            }
            if (name == null || name.isBlank()) {
                name = font.getFamily();
            }
            return name == null || name.isBlank() ? fallback : name;
        } catch (Exception ignored) {
            return fallback;
        }
    }

    private void ensureDirectory(Path path) throws IOException {
        if (Files.exists(path, LinkOption.NOFOLLOW_LINKS)) {
            if (Files.isSymbolicLink(path) || !Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) {
                throw new IOException(messages.get("error.font.dir_unsafe"));
            }
        } else Files.createDirectories(path);
        if (!path.toRealPath().startsWith(root == null ? path.toAbsolutePath().normalize() : root)) {
            throw new IOException(messages.get("error.font.dir_outside_root"));
        }
    }

    private Path safeChild(Path base, String relative) {
        if (relative == null || relative.isBlank()) {
            throw ApiException.localizedNotFound("FONT_NOT_FOUND", "error.font.file_missing");
        }
        Path candidate = base.resolve(relative).normalize();
        if (!candidate.startsWith(base.normalize())) {
            throw ApiException.localizedBadRequest("FONT_PATH_INVALID", "error.font.path_invalid");
        }
        return candidate;
    }

    private String fileFingerprint(Path path) throws IOException {
        try (InputStream input = Files.newInputStream(path)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[1024 * 1024];
            int read;
            while ((read = input.read(buffer)) >= 0) if (read > 0) digest.update(buffer, 0, read);
            return "sha256:" + HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private void deleteQuietly(Path path) {
        if (path == null) return;
        try { Files.deleteIfExists(path); } catch (IOException ignored) { }
    }

    private static final class FontUploadException extends RuntimeException {
        private final String messageKey;

        FontUploadException(String messageKey) {
            super(HumiteMessages.defaultInstance().get(messageKey));
            this.messageKey = messageKey;
        }

        String messageKey() {
            return messageKey;
        }
    }

    public record ReaderFontView(UUID id, String displayName, String familyName, String kind, String source,
                                 String status, String format, String contentUrl, String licenseNote,
                                 java.time.OffsetDateTime createdAt) {}

    public record FontContent(FileSystemResource resource, String mimeType) {}

    private enum Format {
        WOFF2("woff2", "font/woff2"), WOFF("woff", "font/woff"), TTF("ttf", "font/ttf"), OTF("otf", "font/otf");
        private final String extension;
        private final String mimeType;
        Format(String extension, String mimeType) { this.extension = extension; this.mimeType = mimeType; }
        String extension() { return extension; }
        String mimeType() { return mimeType; }
    }
}
