package com.elexvx.humite.articles;

import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import java.security.Principal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Application rules for member-owned and shared article collections. */
@Service
public class ArticleCollectionService {
    public static final int MAX_ARTICLES = 1000;
    private static final int MAX_PREVIEW_ARTICLES = 4;
    private static final Set<String> VISIBILITIES = Set.of("PRIVATE", "MEMBERS");

    private final ArticleCollectionRepository collections;
    private final UserRepository users;

    public ArticleCollectionService(ArticleCollectionRepository collections, UserRepository users) {
        this.collections = collections;
        this.users = users;
    }

    public record Summary(UUID id, String title, String description, String visibility,
                         String ownerDisplayName, boolean ownedByViewer, boolean editable,
                         int articleCount, List<Map<String, Object>> previewArticles, long revision,
                         java.time.OffsetDateTime createdAt, java.time.OffsetDateTime updatedAt) {}
    public record Detail(UUID id, String title, String description, String visibility,
                         String ownerDisplayName, boolean ownedByViewer, boolean editable,
                         int articleCount, List<Map<String, Object>> previewArticles, long revision,
                         java.time.OffsetDateTime createdAt, java.time.OffsetDateTime updatedAt,
                         List<Map<String, Object>> articles) {}
    public record ListResponse(List<Summary> items) {}

    @Transactional(readOnly = true)
    public ListResponse list(String q, Principal principal) {
        var viewer = actor(principal);
        String query = q == null || q.isBlank() ? null : q.trim();
        if (query != null && query.length() > 200)
            throw ApiException.localizedBadRequest("COLLECTION_QUERY_TOO_LONG", "error.collection.query_too_long");
        var rows = collections.findReadableCollections(viewer, query);
        var collectionIds = rows.stream().map(ArticleCollectionRepository.CollectionRow::id).toList();
        var counts = collections.countVisibleArticlesByCollection(collectionIds, viewer);
        var previews = collections.previewVisibleArticlesByCollection(collectionIds, viewer, MAX_PREVIEW_ARTICLES);
        var items = new ArrayList<Summary>(rows.size());
        for (var row : rows) {
            int count = counts.getOrDefault(row.id(), 0);
            if (count > MAX_ARTICLES) throw tooManyArticles();
            var preview = previews.getOrDefault(row.id(), List.of()).stream()
                    .map(ArticleCollectionService::articleView).toList();
            boolean owned = row.ownerId().equals(viewer.id());
            items.add(new Summary(row.id(), row.title(), row.description(), row.visibility(), row.ownerDisplayName(),
                    owned, owned, count, preview, row.revision(), row.createdAt(), row.updatedAt()));
        }
        return new ListResponse(List.copyOf(items));
    }

    @Transactional
    public Detail create(String title, String description, String visibility, Principal principal) {
        var viewer = actor(principal);
        var cleanTitle = validTitle(title);
        var cleanDescription = validDescription(description);
        var cleanVisibility = validVisibility(visibility);
        UUID id = collections.insertCollection(viewer.id(), cleanTitle, cleanDescription, cleanVisibility);
        return get(id.toString(), principal);
    }

    @Transactional(readOnly = true)
    public Detail get(String id, Principal principal) {
        var viewer = actor(principal);
        var row = readable(id, viewer);
        return detail(row, viewer);
    }

    @Transactional
    public Detail update(String id, String title, String description, String visibility, long revision, Principal principal) {
        var viewer = actor(principal);
        var row = editable(id, viewer);
        checkRevision(row, revision);
        String cleanTitle = validTitle(title);
        String cleanDescription = validDescription(description);
        String cleanVisibility = validVisibility(visibility);
        if ("PRIVATE".equals(row.visibility()) && "MEMBERS".equals(cleanVisibility)) {
            var related = collections.findRelatedIds(row.id());
            if (related.size() > MAX_ARTICLES) throw tooManyArticles();
            var sources = collections.findSources(related, viewer, false, true);
            if (sources.size() != related.size()) {
                throw ApiException.localizedNotFound("ARTICLE_NOT_FOUND", "error.collection.articles_not_found");
            }
            if (sources.stream().anyMatch(source -> !"PUBLIC".equals(source.visibility())))
                throw ApiException.localizedConflict("COLLECTION_PRIVATE_ARTICLES", "error.collection.private_articles");
        }
        if (!collections.updateCollection(row.id(), viewer.id(), revision, cleanTitle, cleanDescription, cleanVisibility))
            throw revisionConflict();
        return detailById(row.id(), viewer);
    }

    @Transactional
    public void delete(String id, long revision, Principal principal) {
        var viewer = actor(principal);
        var row = editable(id, viewer);
        checkRevision(row, revision);
        if (!collections.deleteCollection(row.id(), viewer.id(), revision)) throw revisionConflict();
        // The FK cascade removes only collection membership rows; article and reading data are independent.
    }

    @Transactional
    public Detail addArticles(String id, List<UUID> articleIds, long revision, Principal principal) {
        var viewer = actor(principal);
        var row = editable(id, viewer);
        checkRevision(row, revision);
        if (articleIds == null) throw ApiException.localizedBadRequest("ARTICLE_IDS_REQUIRED", "error.collection.article_ids_required");
        if (articleIds.size() > MAX_ARTICLES) throw tooManyArticles();

        var requested = new LinkedHashSet<>(articleIds);
        if (requested.contains(null)) throw ApiException.localizedBadRequest("ARTICLE_ID_INVALID", "error.collection.article_id_invalid");
        var related = collections.findRelatedIds(row.id());
        if (related.size() > MAX_ARTICLES) throw tooManyArticles();
        if (requested.size() != articleIds.size())
            throw ApiException.localizedConflict("DUPLICATE_ARTICLE_ID", "error.collection.duplicate_article");
        var relatedIds = new HashSet<>(related);
        for (UUID articleId : requested) {
            if (relatedIds.contains(articleId))
                throw ApiException.localizedConflict("ARTICLE_ALREADY_IN_COLLECTION", "error.collection.article_already_in");
        }
        var additions = List.copyOf(requested);
        if (related.size() + additions.size() > MAX_ARTICLES) throw tooManyArticles();
        boolean shared = "MEMBERS".equals(row.visibility());
        var sources = collections.findSources(additions, viewer, false, true);
        if (sources.size() != additions.size()) {
            throw ApiException.localizedNotFound("ARTICLE_NOT_FOUND", "error.collection.articles_not_found");
        }
        if (shared && sources.stream().anyMatch(source -> !"PUBLIC".equals(source.visibility()))) {
            throw ApiException.localizedConflict("COLLECTION_ARTICLE_NOT_PUBLIC", "error.collection.article_not_public");
        }

        if (!collections.bumpRevision(row.id(), viewer.id(), revision)) throw revisionConflict();
        collections.rewriteOrder(row.id(), related);
        collections.insertRelations(row.id(), additions, related.size());
        return detailById(row.id(), viewer);
    }

    @Transactional
    public Detail removeArticle(String id, String articleId, long revision, Principal principal) {
        var viewer = actor(principal);
        var row = editable(id, viewer);
        checkRevision(row, revision);
        UUID articleUuid = parseUuid(articleId, "ARTICLE_ID_INVALID", "error.collection.article_id_format_invalid");
        if (!collections.findRelatedIds(row.id()).contains(articleUuid))
            throw ApiException.localizedNotFound("COLLECTION_ARTICLE_NOT_FOUND", "error.collection.article_not_found");
        if (!collections.bumpRevision(row.id(), viewer.id(), revision)) throw revisionConflict();
        if (!collections.deleteRelation(row.id(), articleUuid)) throw revisionConflict();
        return detailById(row.id(), viewer);
    }

    @Transactional
    public Detail reorder(String id, List<UUID> articleIds, long revision, Principal principal) {
        var viewer = actor(principal);
        var row = editable(id, viewer);
        checkRevision(row, revision);
        if (articleIds == null) {
            throw ApiException.localizedBadRequest("ARTICLE_IDS_REQUIRED", "error.collection.reorder_ids_required");
        }
        if (articleIds.size() > MAX_ARTICLES) throw tooManyArticles();
        if (articleIds.stream().anyMatch(java.util.Objects::isNull))
            throw ApiException.localizedBadRequest("ARTICLE_ID_INVALID", "error.collection.article_id_invalid");
        var unique = new LinkedHashSet<>(articleIds);
        if (unique.size() != articleIds.size())
            throw ApiException.localizedConflict("DUPLICATE_ARTICLE_ID", "error.collection.reorder_duplicate_article");

        var current = visibleArticles(row, viewer).stream().map(ArticleCollectionRepository.ArticleRow::id).toList();
        if (current.size() > MAX_ARTICLES) throw tooManyArticles();
        if (!new HashSet<>(current).equals(unique) || current.size() != articleIds.size())
            throw ApiException.localizedConflict("COLLECTION_ORDER_CHANGED", "error.collection.order_changed");
        var hidden = collections.findHiddenRelatedIds(row, viewer);
        var completeStoredOrder = new ArrayList<UUID>(articleIds.size() + hidden.size());
        completeStoredOrder.addAll(articleIds);
        completeStoredOrder.addAll(hidden);
        if (completeStoredOrder.size() > MAX_ARTICLES) throw tooManyArticles();

        if (!collections.bumpRevision(row.id(), viewer.id(), revision)) throw revisionConflict();
        collections.rewriteOrder(row.id(), completeStoredOrder);
        return detailById(row.id(), viewer);
    }

    private HumiteUser actor(Principal principal) {
        if (principal == null) throw ApiException.localizedForbidden("AUTH_REQUIRED", "error.article.auth_required");
        return users.findByUsername(principal.getName())
                .orElseThrow(() -> ApiException.localizedForbidden("AUTH_REQUIRED", "error.article.auth_required"));
    }

    private ArticleCollectionRepository.CollectionRow readable(String rawId, HumiteUser viewer) {
        UUID id = parseUuid(rawId, "COLLECTION_ID_INVALID", "error.collection.id_invalid");
        var row = collections.findReadableCollection(id, viewer);
        if (row == null) throw collectionNotFound();
        return row;
    }

    private ArticleCollectionRepository.CollectionRow editable(String rawId, HumiteUser viewer) {
        var row = readable(rawId, viewer);
        if (!row.ownerId().equals(viewer.id()))
            throw ApiException.localizedForbidden("COLLECTION_EDIT_FORBIDDEN", "error.collection.edit_forbidden");
        return row;
    }

    private Detail detailById(UUID id, HumiteUser viewer) {
        var row = collections.findReadableCollection(id, viewer);
        if (row == null) throw collectionNotFound();
        return detail(row, viewer);
    }

    private Detail detail(ArticleCollectionRepository.CollectionRow row, HumiteUser viewer) {
        return detail(row, viewer, visibleArticles(row, viewer));
    }

    private Detail detail(ArticleCollectionRepository.CollectionRow row, HumiteUser viewer,
                          List<ArticleCollectionRepository.ArticleRow> articles) {
        var summary = summary(row, viewer, articles);
        var articleViews = articles.stream().map(ArticleCollectionService::articleView).toList();
        return new Detail(summary.id(), summary.title(), summary.description(), summary.visibility(),
                summary.ownerDisplayName(), summary.ownedByViewer(), summary.editable(), summary.articleCount(),
                summary.previewArticles(), summary.revision(), summary.createdAt(), summary.updatedAt(), articleViews);
    }

    private Summary summary(ArticleCollectionRepository.CollectionRow row, HumiteUser viewer,
                            List<ArticleCollectionRepository.ArticleRow> articles) {
        if (articles.size() > MAX_ARTICLES) throw tooManyArticles();
        List<Map<String, Object>> preview = articles.stream().limit(MAX_PREVIEW_ARTICLES)
                .map(ArticleCollectionService::articleView).toList();
        boolean owned = row.ownerId().equals(viewer.id());
        return new Summary(row.id(), row.title(), row.description(), row.visibility(), row.ownerDisplayName(),
                owned, owned, articles.size(), preview, row.revision(), row.createdAt(), row.updatedAt());
    }

    private List<ArticleCollectionRepository.ArticleRow> visibleArticles(ArticleCollectionRepository.CollectionRow row,
                                                                          HumiteUser viewer) {
        var articles = collections.findVisibleArticles(row, viewer);
        if (articles.size() > MAX_ARTICLES) throw tooManyArticles();
        return articles;
    }

    private static Map<String, Object> articleView(ArticleCollectionRepository.ArticleRow article) {
        var result = new LinkedHashMap<String, Object>();
        result.put("id", article.id());
        result.put("title", article.title());
        result.put("author", article.author());
        result.put("source_url", article.sourceUrl());
        result.put("published_at", article.publishedAt());
        result.put("visibility", article.visibility());
        result.put("tags", article.tags());
        result.put("cover_url", article.coverUrl());
        result.put("created_at", article.createdAt());
        result.put("updated_at", article.updatedAt());
        return java.util.Collections.unmodifiableMap(result);
    }

    private static void checkRevision(ArticleCollectionRepository.CollectionRow row, long revision) {
        if (row.revision() != revision) throw revisionConflict();
    }

    private static String validTitle(String title) {
        if (title == null || title.isBlank() || title.trim().length() > 240)
            throw ApiException.localizedBadRequest("COLLECTION_TITLE_INVALID", "error.collection.title_invalid");
        return title.trim();
    }

    private static String validDescription(String description) {
        String value = description == null ? "" : description;
        if (value.length() > 4000) throw ApiException.localizedBadRequest("COLLECTION_DESCRIPTION_TOO_LONG", "error.collection.description_too_long");
        return value;
    }

    private static String validVisibility(String visibility) {
        if (!VISIBILITIES.contains(visibility)) throw ApiException.localizedBadRequest("COLLECTION_VISIBILITY_INVALID", "error.collection.visibility_invalid");
        return visibility;
    }

    private static UUID parseUuid(String value, String code, String messageKey) {
        try {
            return UUID.fromString(value);
        } catch (RuntimeException invalid) {
            throw ApiException.localizedBadRequest(code, messageKey);
        }
    }

    private static ApiException collectionNotFound() {
        return ApiException.localizedNotFound("COLLECTION_NOT_FOUND", "error.collection.not_found");
    }

    private static ApiException revisionConflict() {
        return ApiException.localizedConflict("REVISION_CONFLICT", "error.collection.revision_conflict");
    }

    private static ApiException tooManyArticles() {
        return ApiException.localizedBadRequest("COLLECTION_ARTICLE_LIMIT", "error.collection.article_limit");
    }
}
