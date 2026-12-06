package com.elexvx.humite.catalog;

import com.elexvx.humite.common.ApiException;
import jakarta.validation.constraints.Size;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

public record BookIdentifier(@Size(max = 64) String type, @Size(max = 128) String value) {
    public static final int MAX_ENTRIES = 30;
    public static final int MAX_TYPE_LENGTH = 64;
    public static final int MAX_VALUE_LENGTH = 128;

    public BookIdentifier {
        type = type == null ? null : type.strip();
        value = value == null ? null : value.strip();
    }

    public static List<BookIdentifier> normalize(List<BookIdentifier> raw) {
        if (raw == null || raw.isEmpty()) return List.of();
        List<BookIdentifier> normalized = new ArrayList<>();
        for (BookIdentifier entry : raw) {
            if (entry == null) continue;
            String type = entry.type() == null ? "" : entry.type().strip();
            String value = entry.value() == null ? "" : entry.value().strip();
            if (type.isBlank() && value.isBlank()) continue;
            if (type.isBlank() || value.isBlank()) {
                throw ApiException.localizedBadRequest("INVALID_BOOK_IDENTIFIER", "error.metadata.invalid_identifier");
            }
            if (type.length() > MAX_TYPE_LENGTH || value.length() > MAX_VALUE_LENGTH) {
                throw ApiException.localizedBadRequest("INVALID_BOOK_IDENTIFIER", "error.metadata.invalid_identifier");
            }
            BookIdentifier candidate = new BookIdentifier(type, value);
            if (!normalized.contains(candidate)) {
                normalized.add(candidate);
            }
        }
        if (normalized.size() > MAX_ENTRIES) {
            throw ApiException.localizedBadRequest("INVALID_BOOK_IDENTIFIER", "error.metadata.identifier_limit");
        }
        return List.copyOf(normalized);
    }

    public static List<BookIdentifier> cleanLenient(List<BookIdentifier> raw) {
        if (raw == null || raw.isEmpty()) return List.of();
        List<BookIdentifier> cleaned = new ArrayList<>();
        for (BookIdentifier entry : raw) {
            if (entry == null) continue;
            String type = entry.type() == null ? "" : entry.type().strip();
            String value = entry.value() == null ? "" : entry.value().strip();
            if (type.isBlank() || value.isBlank()) continue;
            BookIdentifier candidate = new BookIdentifier(type, value);
            if (!cleaned.contains(candidate)) {
                cleaned.add(candidate);
            }
        }
        return List.copyOf(cleaned);
    }

    public static List<BookIdentifier> deriveFromIsbn(String isbn) {
        if (isbn == null || isbn.isBlank()) return List.of();
        return List.of(new BookIdentifier("ISBN", isbn.strip()));
    }

    public static String extractIsbn(List<BookIdentifier> identifiers) {
        if (identifiers == null || identifiers.isEmpty()) return null;
        return identifiers.stream()
                .filter(entry -> entry != null && entry.type() != null && "ISBN".equalsIgnoreCase(entry.type().strip()))
                .map(BookIdentifier::value)
                .filter(value -> value != null && !value.isBlank())
                .map(String::strip)
                .findFirst()
                .orElse(null);
    }

    public static List<BookIdentifier> syncIsbn(List<BookIdentifier> current, String isbn) {
        List<BookIdentifier> result = new ArrayList<>();
        String cleanIsbn = isbn == null || isbn.isBlank() ? null : isbn.strip();
        boolean replaced = false;
        if (current != null) {
            for (BookIdentifier entry : current) {
                if (entry == null) continue;
                if (entry.type() != null && "ISBN".equalsIgnoreCase(entry.type().strip())) {
                    if (!replaced && cleanIsbn != null) {
                        result.add(new BookIdentifier("ISBN", cleanIsbn));
                        replaced = true;
                    }
                } else {
                    result.add(entry);
                }
            }
        }
        if (!replaced && cleanIsbn != null) {
            result.addFirst(new BookIdentifier("ISBN", cleanIsbn));
        }
        return List.copyOf(result);
    }

    public static Integer normalizeRating(Integer rating) {
        if (rating == null || rating == 0) return null;
        if (rating < 1 || rating > 5) {
            throw ApiException.localizedBadRequest("INVALID_RATING", "error.metadata.invalid_rating");
        }
        return rating;
    }

    public static boolean equalsNormalized(List<BookIdentifier> left, List<BookIdentifier> right) {
        return Objects.equals(left == null ? List.of() : left, right == null ? List.of() : right);
    }
}
