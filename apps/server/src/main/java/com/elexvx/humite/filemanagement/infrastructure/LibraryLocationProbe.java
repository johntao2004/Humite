package com.elexvx.humite.filemanagement.infrastructure;
import com.elexvx.humite.common.HumiteMessages;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.beans.factory.annotation.Value;
@Component
// 仅接受登记基目录下的独立绝对目录，逐段拒绝软链接并生成位置指纹。
// Accepts independent absolute directories below the registration base, rejects symlink segments and derives a location fingerprint.
public class LibraryLocationProbe {
    private final Path base;
    private final PrivateContentStore content;
    private final HumiteMessages messages;

    public LibraryLocationProbe(@Value("${humite.storage.registration-base:/library}") String base, PrivateContentStore content) {
        this(base, content, (HumiteMessages) null);
    }

    @Autowired
    public LibraryLocationProbe(@Value("${humite.storage.registration-base:/library}") String base,
                                PrivateContentStore content,
                                ObjectProvider<HumiteMessages> messagesProvider) {
        this(base, content, messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    private LibraryLocationProbe(String base, PrivateContentStore content, HumiteMessages messages) {
        this.base = Path.of(base).toAbsolutePath().normalize();
        this.content = content;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    public Result inspect(String raw) {
        try {
            Path path = Path.of(raw);
            if (!path.isAbsolute() || !path.equals(path.normalize()) || !path.startsWith(base) || path.equals(base))
                throw new IllegalArgumentException(messages.get("error.library_probe.invalid_base", base));
            Path current = path.getRoot();
            for (Path part : path) {
                current = current.resolve(part);
                if (Files.isSymbolicLink(current)) throw new IllegalArgumentException(messages.get("error.library_probe.symlink"));
            }
            if (!Files.isDirectory(path) || !Files.isReadable(path)) {
                throw new IllegalArgumentException(messages.get("error.library_probe.unreadable"));
            }
            var real = path.toRealPath();
            if (content.overlaps(real)) throw new IllegalArgumentException(messages.get("error.library_probe.overlap"));
            var attrs = Files.readAttributes(real, BasicFileAttributes.class);
            String fingerprint = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest((real + ":" + attrs.fileKey()).getBytes(StandardCharsets.UTF_8)));
            return new Result(real.toString(), fingerprint, Files.isWritable(real), Files.getFileStore(real).getUsableSpace());
        } catch (IllegalArgumentException e) { throw e; }
        catch (Exception e) { throw new IllegalArgumentException(messages.get("error.library_probe.unreachable")); }
    }
    public record Result(String path, String fingerprint, boolean writable, long freeBytes) {}
}
