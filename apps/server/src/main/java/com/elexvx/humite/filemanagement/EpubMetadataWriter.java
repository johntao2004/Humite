package com.elexvx.humite.filemanagement;

import com.elexvx.humite.catalog.BookIdentifier;
import com.elexvx.humite.catalog.BookMetadataRepository.BookMetadata;
import com.elexvx.humite.common.HumiteMessages;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;
import javax.xml.XMLConstants;
import javax.xml.transform.OutputKeys;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.w3c.dom.Document;
import org.w3c.dom.Element;

@Component
// 生成修改元数据后的 EPUB 副本；原文件替换与失败补偿由外层写回服务负责。
// Produces an EPUB copy with updated metadata; the outer writeback service handles replacement and compensation.
public class EpubMetadataWriter {
    private static final String DC = "http://purl.org/dc/elements/1.1/";
    private static final int MAX_COVER_BYTES = 20 * 1024 * 1024;
    private static final int MAX_XML_BYTES = 5 * 1024 * 1024;
    private static final int MAX_MIMETYPE_BYTES = 4096;
    private static final int MAX_EPUB_ENTRIES = 20_000;
    private static final long MAX_EPUB_UNCOMPRESSED_BYTES = 4L * 1024 * 1024 * 1024;
    private final HumiteMessages messages;

    public EpubMetadataWriter() {
        this((HumiteMessages) null);
    }

    @Autowired
    public EpubMetadataWriter(ObjectProvider<HumiteMessages> messagesProvider) {
        this(messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    private EpubMetadataWriter(HumiteMessages messages) {
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    public void write(Path source, Path target, BookMetadata metadata, Path libraryRoot) throws IOException {
        long compressedSize = Math.max(1L, Files.size(source));
        long ratioLimit = Math.max(256L * 1024 * 1024,
                Math.min(MAX_EPUB_UNCOMPRESSED_BYTES, compressedSize > MAX_EPUB_UNCOMPRESSED_BYTES / 250
                        ? MAX_EPUB_UNCOMPRESSED_BYTES : compressedSize * 250));
        long maxTotalBytes = Math.min(ratioLimit, MAX_EPUB_UNCOMPRESSED_BYTES);
        try (ZipFile zip = new ZipFile(source.toFile(), StandardCharsets.UTF_8);
             ZipOutputStream output = new ZipOutputStream(Files.newOutputStream(target), StandardCharsets.UTF_8)) {
            String opfPath = findPackagePath(zip);
            CoverReplacement cover = coverReplacement(zip, opfPath, metadata, libraryRoot);
            long totalBytes = writeMimetypeFirst(zip, output);
            int entryCount = 1;
            var entries = zip.entries();
            while (entries.hasMoreElements()) {
                ZipEntry original = entries.nextElement();
                if (original.getName().equals("mimetype")) continue;
                entryCount++;
                if (entryCount > MAX_EPUB_ENTRIES) {
                    throw new IOException(messages.get("error.epub.too_many_entries"));
                }
                ZipEntry next = new ZipEntry(original.getName());
                next.setTime(original.getTime());
                if (original.isDirectory()) {
                    output.putNextEntry(next);
                    output.closeEntry();
                    continue;
                }
                output.putNextEntry(next);
                if (original.getName().equals(opfPath)) {
                    try (InputStream input = zip.getInputStream(original)) {
                        byte[] opfBytes = FileInspector.readBounded(
                                input, MAX_XML_BYTES, messages.get("error.epub.opf_too_large"));
                        totalBytes = addAndCheckTotal(totalBytes, opfBytes.length, maxTotalBytes);
                        output.write(updatePackage(new ByteArrayInputStream(opfBytes), metadata));
                    }
                } else if (cover != null && original.getName().equals(cover.entryName())) {
                    totalBytes = addAndCheckTotal(totalBytes, cover.bytes().length, maxTotalBytes);
                    output.write(cover.bytes());
                } else {
                    try (InputStream input = zip.getInputStream(original)) {
                        totalBytes += FileInspector.copyBounded(
                                input, output, maxTotalBytes - totalBytes,
                                messages.get("error.epub.uncompressed_too_large"));
                    }
                }
                output.closeEntry();
            }
        }
    }

    private long addAndCheckTotal(long current, long delta, long limit) throws IOException {
        long next = Math.addExact(current, delta);
        if (next > limit) {
            throw new IOException(messages.get("error.epub.uncompressed_too_large"));
        }
        return next;
    }

    private CoverReplacement coverReplacement(ZipFile zip, String opfPath, BookMetadata metadata, Path libraryRoot)
            throws IOException {
        if (metadata.coverCacheKey() == null || metadata.coverCacheKey().isBlank()) return null;
        String entryName = findCoverEntry(zip, opfPath);
        if (entryName == null || zip.getEntry(entryName) == null) return null;
        Path canonicalRoot = libraryRoot.toRealPath();
        Path candidate = canonicalRoot.resolve(metadata.coverCacheKey()).normalize();
        if (!candidate.startsWith(canonicalRoot) || Files.isSymbolicLink(candidate)
                || !Files.isRegularFile(candidate, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException(messages.get("error.epub.cover_cache_unsafe"));
        }
        Path real = candidate.toRealPath();
        if (!real.startsWith(canonicalRoot) || Files.size(real) > MAX_COVER_BYTES) {
            throw new IOException(messages.get("error.epub.cover_cache_too_large"));
        }
        try (InputStream coverStream = Files.newInputStream(real)) {
            return new CoverReplacement(entryName,
                    FileInspector.readBounded(coverStream, MAX_COVER_BYTES, messages.get("error.epub.cover_cache_limit")));
        }
    }

    private String findCoverEntry(ZipFile zip, String opfPath) throws IOException {
        var opf = zip.getEntry(opfPath);
        if (opf == null) throw new IOException(messages.get("error.epub.opf_missing"));
        try (InputStream input = zip.getInputStream(opf)) {
            byte[] bytes = FileInspector.readBounded(input, MAX_XML_BYTES, messages.get("error.epub.opf_too_large"));
            Document document = FileInspector.secureXmlFactory().newDocumentBuilder()
                    .parse(new ByteArrayInputStream(bytes));
            String coverId = null;
            var metadataNodes = document.getElementsByTagNameNS("*", "meta");
            for (int index = 0; index < metadataNodes.getLength(); index++) {
                Element element = (Element) metadataNodes.item(index);
                if ("cover".equals(element.getAttribute("name"))) coverId = element.getAttribute("content");
            }
            var items = document.getElementsByTagNameNS("*", "item");
            for (int index = 0; index < items.getLength(); index++) {
                Element item = (Element) items.item(index);
                if ((coverId != null && coverId.equals(item.getAttribute("id")))
                        || item.getAttribute("properties").contains("cover-image")) {
                    String base = opfPath.contains("/") ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : "";
                    return URI.create(base + item.getAttribute("href")).normalize().getPath();
                }
            }
            return null;
        } catch (IOException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IOException(messages.get("error.epub.cover_locate_failed"), exception);
        }
    }

    private String findPackagePath(ZipFile zip) throws IOException {
        var container = zip.getEntry("META-INF/container.xml");
        if (container == null) throw new IOException(messages.get("error.epub.container_missing"));
        try (InputStream input = zip.getInputStream(container)) {
            byte[] bytes = FileInspector.readBounded(
                    input, MAX_XML_BYTES, messages.get("error.epub.container_too_large"));
            Document document = FileInspector.secureXmlFactory().newDocumentBuilder()
                    .parse(new ByteArrayInputStream(bytes));
            var rootfiles = document.getElementsByTagNameNS("*", "rootfile");
            if (rootfiles.getLength() == 0) throw new IOException(messages.get("error.epub.opf_undeclared"));
            return ((Element) rootfiles.item(0)).getAttribute("full-path");
        } catch (IOException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IOException(messages.get("error.epub.package_parse_failed"), exception);
        }
    }

    private long writeMimetypeFirst(ZipFile zip, ZipOutputStream output) throws IOException {
        var entry = zip.getEntry("mimetype");
        if (entry == null) throw new IOException(messages.get("error.epub.mimetype_missing"));
        byte[] bytes;
        try (InputStream input = zip.getInputStream(entry)) {
            bytes = FileInspector.readBounded(input, MAX_MIMETYPE_BYTES, messages.get("error.epub.mimetype_too_large"));
        }
        CRC32 crc = new CRC32();
        crc.update(bytes);
        ZipEntry stored = new ZipEntry("mimetype");
        stored.setMethod(ZipEntry.STORED);
        stored.setSize(bytes.length);
        stored.setCompressedSize(bytes.length);
        stored.setCrc(crc.getValue());
        output.putNextEntry(stored);
        output.write(bytes);
        output.closeEntry();
        return bytes.length;
    }

    private byte[] updatePackage(InputStream input, BookMetadata metadata) throws IOException {
        try {
            Document document = FileInspector.secureXmlFactory().newDocumentBuilder().parse(input);
            Element metadataElement = (Element) document.getElementsByTagNameNS("*", "metadata").item(0);
            if (metadataElement == null) throw new IOException(messages.get("error.epub.metadata_missing"));
            setDc(document, metadataElement, "title", metadata.title());
            setDc(document, metadataElement, "creator", metadata.author());
            replaceLanguages(document, metadataElement, metadata.language());
            setDc(document, metadataElement, "publisher", metadata.publisher());
            setDc(document, metadataElement, "description", metadata.description());
            replaceIdentifiers(document, metadataElement, metadata);
            replaceSubjects(document, metadataElement, metadata.tags());
            if (metadata.series() != null && !metadata.series().isBlank()) {
                setMeta(document, metadataElement, "calibre:series", metadata.series());
            } else {
                removeMeta(metadataElement, "calibre:series");
            }
            if (metadata.seriesIndex() != null) {
                setMeta(document, metadataElement, "calibre:series_index",
                        metadata.seriesIndex().stripTrailingZeros().toPlainString());
            } else {
                removeMeta(metadataElement, "calibre:series_index");
            }
            if (metadata.rating() != null) {
                setMeta(document, metadataElement, "calibre:rating", String.valueOf(metadata.rating()));
            } else {
                removeMeta(metadataElement, "calibre:rating");
            }
            setMeta(document, metadataElement, "humite:authorBiography", metadata.authorBiography());
            setMeta(document, metadataElement, "humite:tableOfContents", metadata.tableOfContents());
            for (String code : metadata.subjectCodes()) {
                var subject = document.createElementNS(DC, "dc:subject");
                subject.setAttributeNS("http://www.idpf.org/2007/opf", "opf:scheme", "Thema");
                subject.setTextContent(code);
                metadataElement.appendChild(subject);
            }

            TransformerFactory factory = TransformerFactory.newInstance();
            factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            factory.setAttribute(XMLConstants.ACCESS_EXTERNAL_STYLESHEET, "");
            var transformer = factory.newTransformer();
            transformer.setOutputProperty(OutputKeys.ENCODING, "UTF-8");
            transformer.setOutputProperty(OutputKeys.INDENT, "no");
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            transformer.transform(new DOMSource(document), new StreamResult(output));
            return output.toByteArray();
        } catch (IOException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IOException(messages.get("error.epub.update_failed"), exception);
        }
    }

    private void setDc(Document document, Element metadata, String localName, String value) {
        if (value == null || value.isBlank()) return;
        var nodes = metadata.getElementsByTagNameNS(DC, localName);
        Element element;
        if (nodes.getLength() > 0) element = (Element) nodes.item(0);
        else {
            element = document.createElementNS(DC, "dc:" + localName);
            metadata.appendChild(element);
        }
        element.setTextContent(value);
    }

    private void replaceLanguages(Document document, Element metadata, String value) {
        if (value == null || value.isBlank()) return;
        Set<String> seen = new HashSet<>();
        List<String> languages = new ArrayList<>();
        for (String rawCode : value.split(",")) {
            String code = rawCode.strip();
            if (!code.isBlank() && seen.add(code.toLowerCase(Locale.ROOT))) languages.add(code);
        }
        if (languages.isEmpty()) return;
        var nodes = metadata.getElementsByTagNameNS(DC, "language");
        List<Element> existing = new ArrayList<>();
        for (int index = 0; index < nodes.getLength(); index++) existing.add((Element) nodes.item(index));
        existing.forEach(metadata::removeChild);
        for (String language : languages) {
            Element element = document.createElementNS(DC, "dc:language");
            element.setTextContent(language);
            metadata.appendChild(element);
        }
    }

    private void replaceSubjects(Document document, Element metadata, List<String> tags) {
        if (tags == null) return;
        var nodes = metadata.getElementsByTagNameNS(DC, "subject");
        List<Element> existing = new ArrayList<>();
        for (int index = 0; index < nodes.getLength(); index++) existing.add((Element) nodes.item(index));
        existing.forEach(metadata::removeChild);
        for (String tag : tags) {
            Element subject = document.createElementNS(DC, "dc:subject");
            subject.setTextContent(tag);
            metadata.appendChild(subject);
        }
    }

    private void replaceIdentifiers(Document document, Element metadataElement, BookMetadata metadata) {
        List<BookIdentifier> identifiers = metadata.identifiers() != null && !metadata.identifiers().isEmpty()
                ? metadata.identifiers()
                : BookIdentifier.deriveFromIsbn(metadata.isbn());
        String uniqueId = document.getDocumentElement().getAttribute("unique-identifier");
        var nodes = metadataElement.getElementsByTagNameNS(DC, "identifier");
        List<Element> existing = new ArrayList<>();
        for (int index = 0; index < nodes.getLength(); index++) {
            existing.add((Element) nodes.item(index));
        }
        Element preservedUnique = null;
        for (Element node : existing) {
            if (!uniqueId.isBlank() && uniqueId.equals(node.getAttribute("id"))) {
                preservedUnique = node;
            } else {
                metadataElement.removeChild(node);
            }
        }
        if (identifiers.isEmpty()) return;
        String opfNs = "http://www.idpf.org/2007/opf";
        for (int index = 0; index < identifiers.size(); index++) {
            BookIdentifier entry = identifiers.get(index);
            if (preservedUnique != null && index == 0
                    && "ISBN".equalsIgnoreCase(entry.type())
                    && "ISBN".equalsIgnoreCase(preservedUnique.getAttributeNS(opfNs, "scheme"))) {
                preservedUnique.setTextContent(entry.value());
                continue;
            }
            Element element = document.createElementNS(DC, "dc:identifier");
            if (entry.type() != null && !entry.type().isBlank()) {
                element.setAttributeNS(opfNs, "opf:scheme", entry.type());
            }
            element.setTextContent(entry.value());
            metadataElement.appendChild(element);
        }
    }

    private void removeMeta(Element metadata, String name) {
        var nodes = metadata.getElementsByTagNameNS("*", "meta");
        List<Element> toRemove = new ArrayList<>();
        for (int index = 0; index < nodes.getLength(); index++) {
            Element candidate = (Element) nodes.item(index);
            if (name.equals(candidate.getAttribute("name"))) {
                toRemove.add(candidate);
            }
        }
        toRemove.forEach(metadata::removeChild);
    }

    private void setMeta(Document document, Element metadata, String name, String value) {
        if (value == null || value.isBlank()) return;
        var nodes = metadata.getElementsByTagNameNS("*", "meta");
        Element found = null;
        for (int index = 0; index < nodes.getLength(); index++) {
            Element candidate = (Element) nodes.item(index);
            if (name.equals(candidate.getAttribute("name"))) found = candidate;
        }
        if (found == null) {
            found = document.createElement("meta");
            found.setAttribute("name", name);
            metadata.appendChild(found);
        }
        found.setAttribute("content", value);
    }

    private record CoverReplacement(String entryName, byte[] bytes) {}
}
