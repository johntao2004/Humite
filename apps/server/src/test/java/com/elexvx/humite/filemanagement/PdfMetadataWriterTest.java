package com.elexvx.humite.filemanagement;

import static org.assertj.core.api.Assertions.assertThat;

import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookIdentifier;
import com.elexvx.humite.catalog.BookMetadataRepository.BookMetadata;
import com.elexvx.humite.ingestion.BookMetadataExtractor;
import java.math.BigDecimal;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class PdfMetadataWriterTest {
    @TempDir
    Path temporary;

    @Test
    void writesCustomPropertiesAndRoundTripsIdentifiersRatingSeriesAndSeriesIndex() throws Exception {
        Path source = temporary.resolve("source.pdf");
        try (var document = new PDDocument()) {
            document.addPage(new PDPage());
            document.save(source.toFile());
        }

        Path written = temporary.resolve("written.pdf");
        BookMetadata metadata = new BookMetadata(
                UUID.randomUUID(), "PDF书名", null, List.of("作者甲"), List.of(), "zh-CN", "出版社", "2026-01",
                "9787302123456",
                List.of(new BookIdentifier("ISBN", "9787302123456"), new BookIdentifier("DOI", "10.1000/pdf")),
                5, "简介", "计算机科学丛书", new BigDecimal("2.50"),
                List.of("算法", "图论"), List.of("UYQ"), null, null, Map.of(), false, null, null, null, null, List.of());

        new PdfMetadataWriter().write(source, written, metadata);

        try (var loaded = Loader.loadPDF(written.toFile())) {
            var info = loaded.getDocumentInformation();
            assertThat(info.getCustomMetadataValue("HumiteRating")).isEqualTo("5");
            assertThat(info.getCustomMetadataValue("HumiteSeries")).isEqualTo("计算机科学丛书");
            assertThat(info.getCustomMetadataValue("HumiteSeriesIndex")).isEqualTo("2.5");
            assertThat(info.getCustomMetadataValue("Thema")).isEqualTo("UYQ");
            assertThat(info.getCustomMetadataValue("HumiteIdentifiers")).contains("9787302123456", "10.1000/pdf");
        }

        var extracted = new BookMetadataExtractor().extract(written, BookFormat.PDF, temporary, "sha256:pdf");
        assertThat(extracted.isbn()).isEqualTo("9787302123456");
        assertThat(extracted.identifiers()).containsExactly(
                new BookIdentifier("ISBN", "9787302123456"),
                new BookIdentifier("DOI", "10.1000/pdf"));
        assertThat(extracted.rating()).isEqualTo(5);
        assertThat(extracted.series()).isEqualTo("计算机科学丛书");
        assertThat(extracted.seriesIndex()).isEqualByComparingTo("2.5");
        assertThat(extracted.subjectCodes()).containsExactly("UYQ");

        Path cleared = temporary.resolve("cleared.pdf");
        BookMetadata emptyFields = new BookMetadata(
                UUID.randomUUID(), "PDF书名", null, List.of("作者甲"), List.of(), "zh-CN", null, null,
                null, List.of(), null, null, null, null,
                List.of(), List.of(), null, null, Map.of(), false, null, null, null, null, List.of());
        new PdfMetadataWriter().write(written, cleared, emptyFields);

        try (var loadedCleared = Loader.loadPDF(cleared.toFile())) {
            var info = loadedCleared.getDocumentInformation();
            assertThat(info.getCustomMetadataValue("HumiteIdentifiers")).isNull();
            assertThat(info.getCustomMetadataValue("HumiteRating")).isNull();
            assertThat(info.getCustomMetadataValue("HumiteSeries")).isNull();
            assertThat(info.getCustomMetadataValue("HumiteSeriesIndex")).isNull();
        }
    }
}
