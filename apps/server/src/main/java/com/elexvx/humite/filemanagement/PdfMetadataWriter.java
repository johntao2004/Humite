package com.elexvx.humite.filemanagement;

import com.elexvx.humite.catalog.BookIdentifier;
import com.elexvx.humite.catalog.BookMetadataRepository.BookMetadata;
import com.elexvx.humite.common.HumiteMessages;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.stream.Collectors;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.common.PDMetadata;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
// 把更新元数据写入 PDF 副本；不负责外层文件租约、预览或原文件替换。
// Writes updated metadata to a PDF copy; outer layers own leases, previews and original-file replacement.
public class PdfMetadataWriter {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final HumiteMessages messages;

    public PdfMetadataWriter() {
        this((HumiteMessages) null);
    }

    @Autowired
    public PdfMetadataWriter(ObjectProvider<HumiteMessages> messagesProvider) {
        this(messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    private PdfMetadataWriter(HumiteMessages messages) {
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    public void write(Path source, Path target, BookMetadata metadata) throws IOException {
        try (var document = Loader.loadPDF(source.toFile())) {
            if (document.isEncrypted()) {
                throw new IOException(messages.get("error.pdf.encrypted_write_forbidden"));
            }
            if (!document.getSignatureDictionaries().isEmpty()) {
                throw new IOException(messages.get("error.pdf.signed_write_forbidden"));
            }
            var info = document.getDocumentInformation();
            info.setCustomMetadataValue("Thema", String.join(",", metadata.subjectCodes()));
            info.setCustomMetadataValue("HumiteAuthorBiography", metadata.authorBiography());
            info.setCustomMetadataValue("HumiteTableOfContents", metadata.tableOfContents());
            List<BookIdentifier> identifiers = metadata.identifiers() != null && !metadata.identifiers().isEmpty()
                    ? metadata.identifiers()
                    : BookIdentifier.deriveFromIsbn(metadata.isbn());
            info.setCustomMetadataValue("HumiteIdentifiers", serializeIdentifiers(identifiers));
            info.setCustomMetadataValue("HumiteRating",
                    metadata.rating() == null ? null : String.valueOf(metadata.rating()));
            info.setCustomMetadataValue("HumiteSeries", metadata.series());
            info.setCustomMetadataValue("HumiteSeriesIndex",
                    metadata.seriesIndex() == null ? null : metadata.seriesIndex().stripTrailingZeros().toPlainString());
            info.setTitle(metadata.title());
            info.setAuthor(metadata.author());
            info.setSubject(metadata.description());
            info.setKeywords(metadata.tags() == null ? null : String.join(", ", metadata.tags()));
            document.setDocumentInformation(info);

            PDMetadata xmp = new PDMetadata(document);
            xmp.importXMPMetadata(xmp(metadata).getBytes(StandardCharsets.UTF_8));
            document.getDocumentCatalog().setMetadata(xmp);
            document.save(target.toFile());
        }
    }

    private String xmp(BookMetadata metadata) {
        String creators = metadata.author() == null ? "" : "<rdf:li>" + xml(metadata.author()) + "</rdf:li>";
        String subjects = metadata.tags() == null ? "" : metadata.tags().stream()
                .map(value -> "<rdf:li>" + xml(value) + "</rdf:li>").collect(Collectors.joining());
        String isbn = BookIdentifier.extractIsbn(metadata.identifiers());
        if (isbn == null || isbn.isBlank()) {
            isbn = metadata.isbn() == null || metadata.isbn().isBlank() ? null : metadata.isbn().strip();
        }
        String identifierTag = isbn == null ? "" : "\n      <dc:identifier>" + xml(isbn) + "</dc:identifier>";
        return """
                <?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
                <x:xmpmeta xmlns:x="adobe:ns:meta/">
                  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
                    <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
                      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">%s</rdf:li></rdf:Alt></dc:title>
                      <dc:creator><rdf:Seq>%s</rdf:Seq></dc:creator>
                      <dc:description><rdf:Alt><rdf:li xml:lang="x-default">%s</rdf:li></rdf:Alt></dc:description>
                      <dc:subject><rdf:Bag>%s</rdf:Bag></dc:subject>%s
                    </rdf:Description>
                  </rdf:RDF>
                </x:xmpmeta>
                <?xpacket end="w"?>
                """.formatted(xml(metadata.title()), creators, xml(metadata.description()), subjects, identifierTag);
    }

    private String serializeIdentifiers(List<BookIdentifier> identifiers) {
        if (identifiers == null || identifiers.isEmpty()) return null;
        try {
            return JSON.writeValueAsString(identifiers);
        } catch (Exception exception) {
            throw new IllegalStateException(exception);
        }
    }

    private String xml(String value) {
        if (value == null) return "";
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace("\"", "&quot;").replace("'", "&apos;");
    }
}
