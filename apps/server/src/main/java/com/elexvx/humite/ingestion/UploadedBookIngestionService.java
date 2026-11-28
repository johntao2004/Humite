package com.elexvx.humite.ingestion;

import com.elexvx.humite.catalog.BookFormat;
import com.elexvx.humite.catalog.knowledge.KnowledgeDraft;
import com.elexvx.humite.catalog.knowledge.KnowledgeDraftService;
import com.elexvx.humite.catalog.terms.MetadataTermService;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.LocalizedIllegalStateException;
import com.elexvx.humite.filemanagement.FileInspector.Inspection;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Atomically creates an uploaded catalog record and attaches its validated knowledge draft. */
@Service
public class UploadedBookIngestionService {
    private final CatalogIngestionRepository catalog;
    private final KnowledgeDraftService knowledge;
    private final MetadataTermService terms;
    private final HumiteMessages messages;

    public UploadedBookIngestionService(CatalogIngestionRepository catalog, KnowledgeDraftService knowledge,
                                       MetadataTermService terms) {
        this(catalog, knowledge, terms, (HumiteMessages) null);
    }

    @Autowired
    public UploadedBookIngestionService(CatalogIngestionRepository catalog, KnowledgeDraftService knowledge,
                                       MetadataTermService terms, ObjectProvider<HumiteMessages> messagesProvider) {
        this(catalog, knowledge, terms,
                messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    private UploadedBookIngestionService(CatalogIngestionRepository catalog, KnowledgeDraftService knowledge,
                                         MetadataTermService terms, HumiteMessages messages) {
        this.catalog = catalog;
        this.knowledge = knowledge;
        this.terms = terms;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    public UploadedBookIngestionService(CatalogIngestionRepository catalog, KnowledgeDraftService knowledge) {
        this(catalog, knowledge, null);
    }

    @Transactional
    public UUID createUploaded(UUID bookId, UUID actorId, UUID rootId, String relativePath, String normalizedPath,
                               BookFormat format, BasicFileAttributes attributes, String fingerprint,
                               Inspection inspection, ExtractedBook metadata, String metadataSourcesJson,
                               String[] manualOverrides, CatalogIngestionRepository.CoverAssetInput coverAsset,
                               KnowledgeDraft knowledgeDraft) {
        return createUploaded(bookId, actorId, rootId, relativePath, normalizedPath, format, attributes, fingerprint,
                inspection, metadata, metadataSourcesJson, manualOverrides, coverAsset, knowledgeDraft, null);
    }

    @Transactional
    public UUID createUploaded(UUID bookId, UUID actorId, UUID rootId, String relativePath, String normalizedPath,
                               BookFormat format, BasicFileAttributes attributes, String fingerprint,
                               Inspection inspection, ExtractedBook metadata, String metadataSourcesJson,
                               String[] manualOverrides, CatalogIngestionRepository.CoverAssetInput coverAsset,
                               KnowledgeDraft knowledgeDraft, java.util.List<String> knowledgeTerms) {
        ExtractedBook canonicalMetadata = metadata;
        if (terms != null) {
            canonicalMetadata = metadata.withCatalogTerms(terms.canonicalSeries(metadata.series()), terms.canonicalTags(metadata.tags()));
        }
        if (terms == null && knowledgeTerms != null) {
            throw new LocalizedIllegalStateException(messages, "error.upload.metadata_terms_unconfigured");
        }
        if (knowledge == null && knowledgeDraft != null) {
            throw new LocalizedIllegalStateException(messages, "error.upload.knowledge_draft_unconfigured");
        }
        UUID result = catalog.createUploaded(bookId, actorId, rootId, relativePath, normalizedPath, format,
                attributes, fingerprint, inspection, canonicalMetadata, metadataSourcesJson, manualOverrides, coverAsset);
        if (terms != null) {
            terms.ensureLanguages(canonicalMetadata.language());
            terms.saveUploadedBookKnowledgeTerms(bookId, knowledgeTerms);
        }
        if (knowledgeDraft != null) knowledge.saveUploadedBook(bookId, knowledgeDraft);
        return result;
    }
}
