package com.elexvx.humite.filemanagement;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;

import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.BookIdentifier;
import com.elexvx.humite.catalog.BookMetadataRepository.BookMetadata;
import com.elexvx.humite.ingestion.BookMetadataExtractor;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class EpubMetadataWriterTest {
    @TempDir
    Path temporary;

    @Test
    void rejectsOversizedMimetypeEntryBeforeExhaustingMemory() throws Exception {
        Path source = temporary.resolve("oversized-mimetype.epub");
        Path target = temporary.resolve("out.epub");
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(source), StandardCharsets.UTF_8)) {
            output.putNextEntry(new ZipEntry("mimetype"));
            output.write("a".repeat(8192).getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
            output.putNextEntry(new ZipEntry("META-INF/container.xml"));
            output.write("<container><rootfiles><rootfile full-path='book.opf'/></rootfiles></container>"
                    .getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
            output.putNextEntry(new ZipEntry("book.opf"));
            output.write("<package><metadata/></package>".getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
        }
        BookMetadata metadata = new BookMetadata(UUID.randomUUID(), "标题", null, List.of("作者"), List.of(),
                "zh", null, null, null, null, null, null, List.of(), List.of(), null, null, Map.of(), false, null, null);
        assertThrows(IOException.class, () -> new EpubMetadataWriter().write(source, target, metadata, temporary));
    }

    @Test
    void rejectsOversizedOpfEntryWithExplicitLimit() throws Exception {
        Path source = temporary.resolve("oversized-opf.epub");
        Path target = temporary.resolve("out-opf.epub");
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(source), StandardCharsets.UTF_8)) {
            output.putNextEntry(new ZipEntry("mimetype"));
            output.write("application/epub+zip".getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
            output.putNextEntry(new ZipEntry("META-INF/container.xml"));
            output.write("<container><rootfiles><rootfile full-path='book.opf'/></rootfiles></container>"
                    .getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
            output.putNextEntry(new ZipEntry("book.opf"));
            byte[] block = " ".repeat(1024 * 1024).getBytes(StandardCharsets.UTF_8);
            for (int i = 0; i < 6; i++) {
                output.write(block);
            }
            output.closeEntry();
        }
        BookMetadata metadata = new BookMetadata(UUID.randomUUID(), "标题", null, List.of("作者"), List.of(),
                "zh", null, null, null, null, null, null, List.of(), List.of(), null, null, Map.of(), false, null, null);
        assertThrows(IOException.class, () -> new EpubMetadataWriter().write(source, target, metadata, temporary));
    }

    @Test
    void writesMultipleIdentifiersRatingSeriesAndSeriesIndexAndRoundTrips() throws Exception {
        Path source = temporary.resolve("valid.epub");
        Path target = temporary.resolve("written.epub");
        try (ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(source), StandardCharsets.UTF_8)) {
            output.putNextEntry(new ZipEntry("mimetype"));
            output.write("application/epub+zip".getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
            output.putNextEntry(new ZipEntry("META-INF/container.xml"));
            output.write("<container xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"OPS/content.opf\"/></rootfiles></container>"
                    .getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
            output.putNextEntry(new ZipEntry("OPS/content.opf"));
            output.write("""
                    <package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" unique-identifier="uid">
                      <metadata>
                        <dc:title>旧书名</dc:title>
                        <dc:identifier id="uid">urn:uuid:11111111-1111-1111-1111-111111111111</dc:identifier>
                      </metadata>
                      <manifest/>
                    </package>
                    """.getBytes(StandardCharsets.UTF_8));
            output.closeEntry();
        }

        BookMetadata metadata = new BookMetadata(
                UUID.randomUUID(), "新书名", null, List.of("作者"), List.of(), "zh-CN", "出版社", "2026-01",
                "9787302123456",
                List.of(new BookIdentifier("ISBN", "9787302123456"), new BookIdentifier("DOI", "10.1000/182")),
                5, "简介", "计算机科学丛书", new BigDecimal("2.5"),
                List.of("算法"), List.of("UYQ"), null, null, Map.of(), false, null, null, null, null, List.of());

        new EpubMetadataWriter().write(source, target, metadata, temporary);

        var extracted = new BookMetadataExtractor().extract(target, BookFormat.EPUB, temporary, "sha256:epub");
        assertThat(extracted.isbn()).isEqualTo("9787302123456");
        assertThat(extracted.identifiers()).contains(
                new BookIdentifier("ISBN", "9787302123456"),
                new BookIdentifier("DOI", "10.1000/182"));
        assertThat(extracted.rating()).isEqualTo(5);
        assertThat(extracted.series()).isEqualTo("计算机科学丛书");
        assertThat(extracted.seriesIndex()).isEqualByComparingTo("2.5");

        Path cleared = temporary.resolve("cleared.epub");
        BookMetadata clearedMetadata = new BookMetadata(
                metadata.id(), "新书名", null, List.of("作者"), List.of(), "zh-CN", null, null,
                null, List.of(), null, null, null, null,
                List.of(), List.of(), null, null, Map.of(), false, null, null, null, null, List.of());
        new EpubMetadataWriter().write(target, cleared, clearedMetadata, temporary);

        var clearedExtracted = new BookMetadataExtractor().extract(cleared, BookFormat.EPUB, temporary, "sha256:epub-clear");
        assertThat(clearedExtracted.isbn()).isNull();
        assertThat(clearedExtracted.identifiers()).isEmpty();
        assertThat(clearedExtracted.rating()).isNull();
        assertThat(clearedExtracted.series()).isNull();
        assertThat(clearedExtracted.seriesIndex()).isNull();
        try (var zip = new java.util.zip.ZipFile(cleared.toFile(), StandardCharsets.UTF_8)) {
            String opf = new String(zip.getInputStream(zip.getEntry("OPS/content.opf")).readAllBytes(), StandardCharsets.UTF_8);
            assertThat(opf).contains("urn:uuid:11111111-1111-1111-1111-111111111111");
            assertThat(opf).doesNotContain("9787302123456", "10.1000/182");
        }
    }
}
