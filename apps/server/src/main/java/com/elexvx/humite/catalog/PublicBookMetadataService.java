package com.elexvx.humite.catalog;

import com.elexvx.humite.catalog.knowledge.KnowledgeRepository;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.filemanagement.infrastructure.BookBibliographyReader;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/** Public bibliography projection; never exposes storage identifiers or personal reading data. */
@Service
public class PublicBookMetadataService {
    private static final Set<String> SOURCE_FIELDS = Set.of("title", "subtitle", "authors", "translators",
            "language", "publisher", "publishedDate", "isbn", "identifiers", "rating", "description", "series", "seriesIndex",
            "tags", "subjectCodes", "authorBiography", "tableOfContents");
    private static final Set<String> SOURCE_VALUES = Set.of("FILE", "FILENAME", "OPEN_LIBRARY", "WIKIDATA",
            "AI", "MANUAL");
    private final DisplayCatalogService display;
    private final BookMetadataRepository metadata;
    private final BookRepository books;
    private final KnowledgeTextGateway source;
    private final KnowledgeRepository knowledge;

    public PublicBookMetadataService(DisplayCatalogService display, BookMetadataRepository metadata,
                                     BookRepository books, KnowledgeTextGateway source) {
        this(display, metadata, books, source, (KnowledgeRepository) null);
    }

    @Autowired
    public PublicBookMetadataService(DisplayCatalogService display, BookMetadataRepository metadata,
                                     BookRepository books, KnowledgeTextGateway source,
                                     ObjectProvider<KnowledgeRepository> knowledgeProvider) {
        this(display, metadata, books, source, knowledgeProvider == null ? null : knowledgeProvider.getIfAvailable());
    }

    private PublicBookMetadataService(DisplayCatalogService display, BookMetadataRepository metadata,
                                      BookRepository books, KnowledgeTextGateway source,
                                      KnowledgeRepository knowledge) {
        this.display = display;
        this.metadata = metadata;
        this.books = books;
        this.source = source;
        this.knowledge = knowledge;
    }

    public PublicMetadata metadata(UUID bookId) {
        var publicBook = display.findPublic(bookId);
        var value = metadata.find(bookId).orElseThrow(() -> ApiException.localizedNotFound("BOOK_NOT_FOUND", "error.catalog.book_not_found"));
        var publicSources = new LinkedHashMap<String, String>();
        value.sources().forEach((field, origin) -> {
            if (field != null && origin != null && SOURCE_FIELDS.contains(field) && SOURCE_VALUES.contains(origin)) {
                publicSources.put(field, origin);
            }
        });
        List<String> knowledgeTerms = value.knowledgeTerms();
        if ((knowledgeTerms == null || knowledgeTerms.isEmpty()) && knowledge != null) {
            var preferred = books.findPreferredFile(bookId);
            if (preferred.isPresent()) {
                var currentKnowledge = knowledge.current(preferred.get());
                if (currentKnowledge.isPresent() && "READY".equals(currentKnowledge.get().status())) {
                    knowledgeTerms = currentKnowledge.get().points().stream()
                            .map(point -> point.name())
                            .filter(name -> name != null && !name.isBlank())
                            .map(String::strip)
                            .distinct()
                            .toList();
                }
            }
        }
        return new PublicMetadata(value.id(), value.title(), value.subtitle(), value.authors(), value.translators(),
                value.language(), value.publisher(), value.publishedDate(), value.isbn(), value.identifiers(),
                value.rating(), value.description(), value.series(), value.seriesIndex(), value.tags(),
                value.subjectCodes(), publicBook.coverUrl(), Map.copyOf(publicSources), value.authorBiography(),
                value.tableOfContents(), knowledgeTerms == null ? List.of() : knowledgeTerms);
    }

    public BookBibliographyReader.Source bibliography(UUID bookId) throws Exception {
        display.findPublic(bookId);
        var file = books.findPreferredFile(bookId).orElseThrow(() -> ApiException.localizedNotFound("BOOK_FILE_NOT_FOUND", "error.catalog.book_file_unavailable"));
        // The shared gateway enforces managed roots, read leases and before/after fingerprints.
        return source.bibliography(file);
    }

    public record PublicMetadata(UUID id, String title, String subtitle, List<String> authors, List<String> translators,
                                 String language, String publisher, String publishedDate, String isbn,
                                 List<BookIdentifier> identifiers, Integer rating, String description,
                                 String series, BigDecimal seriesIndex, List<String> tags, List<String> subjectCodes,
                                 String coverUrl, Map<String, String> sources, String authorBiography,
                                 String tableOfContents, List<String> knowledgeTerms) {
        public PublicMetadata(UUID id, String title, String subtitle, List<String> authors, List<String> translators,
                              String language, String publisher, String publishedDate, String isbn, String description,
                              String series, BigDecimal seriesIndex, List<String> tags, List<String> subjectCodes,
                              String coverUrl, Map<String, String> sources, String authorBiography,
                              String tableOfContents, List<String> knowledgeTerms) {
            this(id, title, subtitle, authors, translators, language, publisher, publishedDate, isbn,
                    BookIdentifier.deriveFromIsbn(isbn), null, description, series, seriesIndex, tags, subjectCodes,
                    coverUrl, sources, authorBiography, tableOfContents, knowledgeTerms);
        }
    }
}
