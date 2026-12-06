package com.elexvx.humite.ingestion;

import com.elexvx.humite.catalog.BookIdentifier;
import com.elexvx.humite.common.HumiteMessages;
import java.math.BigDecimal;
import java.util.List;

// 规范化提取结果中的空字符串与人员列表，确保后续入库拥有标题和作者回退值。
// Normalizes blank strings and contributor lists so ingestion receives title/author fallback values.
public record ExtractedBook(
        String title,
        String subtitle,
        List<String> authors,
        List<String> translators,
        String description,
        String language,
        String publisher,
        String publishedDate,
        String isbn,
        List<BookIdentifier> identifiers,
        Integer rating,
        String series,
        BigDecimal seriesIndex,
        List<String> tags,
        String coverCacheKey,
        Integer pageCount,
        Long wordCount, List<String> subjectCodes, String authorBiography, String tableOfContents) {
    public ExtractedBook(String title, String subtitle, List<String> authors, List<String> translators,
                         String description, String language, String publisher, String publishedDate, String isbn,
                         String series, BigDecimal seriesIndex, List<String> tags, String coverCacheKey,
                         Integer pageCount, Long wordCount, List<String> subjectCodes, String authorBiography,
                         String tableOfContents) {
        this(title, subtitle, authors, translators, description, language, publisher, publishedDate, isbn,
                BookIdentifier.deriveFromIsbn(isbn), null, series, seriesIndex, tags, coverCacheKey, pageCount,
                wordCount, subjectCodes, authorBiography, tableOfContents);
    }

    public ExtractedBook(String title, String subtitle, List<String> authors, List<String> translators,
                         String description, String language, String publisher, String publishedDate, String isbn,
                         String series, BigDecimal seriesIndex, List<String> tags, String coverCacheKey,
                         Integer pageCount, Long wordCount) {
        this(title, subtitle, authors, translators, description, language, publisher, publishedDate, isbn,
                series, seriesIndex, tags, coverCacheKey, pageCount, wordCount, List.of(), null, null);
    }

    public ExtractedBook {
        HumiteMessages messages = HumiteMessages.defaultInstance();
        title = BookMetadataExtractor.isPlaceholderTitle(title) ? messages.get("ingestion.book.untitled") : title.strip();
        authors = clean(authors).isEmpty() ? List.of(messages.get("ingestion.book.unknown_author")) : clean(authors);
        translators = clean(translators);
        tags = clean(tags);
        subjectCodes = com.elexvx.humite.catalog.ThemaSubjects.extract(subjectCodes);
        authorBiography = blankToNull(authorBiography);
        tableOfContents = blankToNull(tableOfContents);
        subtitle = blankToNull(subtitle);
        description = blankToNull(description);
        language = blankToNull(language);
        publisher = blankToNull(publisher);
        publishedDate = blankToNull(publishedDate);
        isbn = blankToNull(isbn);
        identifiers = BookIdentifier.cleanLenient(identifiers);
        if (identifiers.isEmpty() && isbn != null) {
            identifiers = BookIdentifier.deriveFromIsbn(isbn);
        }
        if (isbn == null) {
            isbn = BookIdentifier.extractIsbn(identifiers);
        }
        rating = rating != null && rating >= 1 && rating <= 5 ? rating : null;
        series = blankToNull(series);
    }

    public String author() {
        return String.join(" / ", authors);
    }

    public ExtractedBook withCatalogTerms(String selectedSeries, List<String> selectedTags) {
        return new ExtractedBook(title, subtitle, authors, translators, description, language, publisher, publishedDate,
                isbn, identifiers, rating, selectedSeries, seriesIndex, selectedTags, coverCacheKey, pageCount,
                wordCount, subjectCodes, authorBiography, tableOfContents);
    }

    private static List<String> clean(List<String> values) {
        return values == null ? List.of() : values.stream()
                .filter(value -> value != null && !value.isBlank()).map(String::strip).distinct().toList();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
