package com.elexvx.humite.filemanagement;

import com.elexvx.humite.catalog.BookFile;
import com.elexvx.humite.common.ApiException;
import java.util.Locale;
import java.util.Set;

// 把重命名输入转换为受控目标路径，并保留原书格式扩展名规则。
// Converts rename input to a controlled destination while preserving format-extension rules.
final class RenameTargetPath {
    private static final Set<String> BOOK_EXTENSIONS = Set.of(".epub", ".pdf");

    private RenameTargetPath() {}

    static String resolve(BookFile file, String requestedName, PathPolicy pathPolicy) {
        if (requestedName == null || requestedName.isBlank()) {
            throw ApiException.localizedBadRequest("TARGET_REQUIRED", "error.rename.target_required");
        }
        String rawName = requestedName.strip();
        if (rawName.indexOf('/') >= 0 || rawName.indexOf('\\') >= 0) {
            throw ApiException.localizedBadRequest("RENAME_NAME_ONLY", "error.rename.name_only");
        }

        String name = pathPolicy.normalizeRelative(rawName);
        String expectedExtension = "." + file.format().name().toLowerCase(Locale.ROOT);
        int lastDot = name.lastIndexOf('.');
        if (lastDot > 0) {
            String typedExtension = name.substring(lastDot).toLowerCase(Locale.ROOT);
            if (BOOK_EXTENSIONS.contains(typedExtension) && !typedExtension.equals(expectedExtension)) {
                throw ApiException.localizedBadRequest(
                        "FORMAT_EXTENSION_MISMATCH", "error.rename.extension_mismatch", expectedExtension);
            }
        }
        if (name.toLowerCase(Locale.ROOT).endsWith(expectedExtension)) {
            name = name.substring(0, name.length() - expectedExtension.length());
        }
        if (name.isBlank()) {
            throw ApiException.localizedBadRequest("TARGET_REQUIRED", "error.rename.target_required");
        }

        String sourceRelative = pathPolicy.normalizeRelative(file.relativePath());
        int slash = sourceRelative.lastIndexOf('/');
        String parent = slash < 0 ? "" : sourceRelative.substring(0, slash);
        return (parent.isEmpty() ? "" : parent + "/") + name + expectedExtension;
    }
}
