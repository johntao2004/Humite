package com.elexvx.humite.annotations;

import com.elexvx.humite.articles.ArticleService;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.catalog.BookReviewRepository.BookReview;
import com.elexvx.humite.catalog.BookReviewService;
import com.elexvx.humite.catalog.ReviewVisibility;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.users.UserRepository;
import java.nio.charset.StandardCharsets;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ReadingPostsService {
    public enum Kind { BOOK, ARTICLE, ALL }
    private final ArticlePostRepository articles;
    private final BookReviewService books;
    private final BookRepository catalog;
    private final ArticleService articleAccess;
    private final UserRepository users;
    private final HumiteMessages messages;

    public ReadingPostsService(ArticlePostRepository articles, BookReviewService books, BookRepository catalog,
                               ArticleService articleAccess, UserRepository users) {
        this(articles, books, catalog, articleAccess, users, (HumiteMessages) null);
    }

    @Autowired
    public ReadingPostsService(ArticlePostRepository articles, BookReviewService books, BookRepository catalog,
                               ArticleService articleAccess, UserRepository users,
                               ObjectProvider<HumiteMessages> messagesProvider) {
        this(articles, books, catalog, articleAccess, users,
                messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    ReadingPostsService(ArticlePostRepository articles, BookReviewService books, BookRepository catalog,
                        ArticleService articleAccess, UserRepository users, HumiteMessages messages) {
        this.articles=articles; this.books=books; this.catalog=catalog; this.articleAccess=articleAccess; this.users=users;
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
    }

    @Transactional(readOnly=true)
    public Page mine(Kind kind, UUID sourceId, String cursor, Principal principal) {
        if (sourceId == null) return mine(kind,cursor,principal);
        actor(principal);
        if (kind != Kind.BOOK) throw ApiException.localizedBadRequest("UNSUPPORTED_POST_FILTER","error.posts.unsupported_filter");
        var rows=books.list(sourceId,principal);
        String label=rows.isEmpty() ? null : ownedSourceTitle(Kind.BOOK,sourceId,principal);
        var items=rows.stream().map(row -> decorate(book(row),label,true)).toList();
        return new Page(items,null);
    }

    @Transactional(readOnly=true)
    public Page mine(Kind kind, String cursor, Principal principal) {
        var user=actor(principal);
        Cursor before=decode(cursor);
        var items=new ArrayList<Post>();
        if (kind != Kind.ARTICLE) books.mine(principal,before.time(),before.id(),31).forEach(row -> items.add(book(row)));
        if (kind != Kind.BOOK) articles.mine(user.id(),before.time(),before.id(),31).forEach(row -> items.add(article(row)));
        var sorted=items.stream().sorted(Comparator.comparing((Post post) -> post.createdAt().toInstant()).reversed()
                .thenComparing(post -> post.id().toString(),Comparator.reverseOrder())).toList();
        var top=sorted.stream().limit(30).toList();
        var bookIds=top.stream().filter(p -> p.kind()==Kind.BOOK).map(Post::sourceId).distinct().toList();
        var articleIds=top.stream().filter(p -> p.kind()==Kind.ARTICLE).map(Post::sourceId).distinct().toList();
        var bookTitles=catalog.references(bookIds);
        var articleTitles=articleAccess.references(articleIds,principal);
        String unavailableLabel=messages.get("posts.source_unavailable");
        var selected=top.stream().map(post -> {
            String title=(post.kind()==Kind.BOOK ? bookTitles : articleTitles).getOrDefault(post.sourceId(),unavailableLabel);
            return decorate(post,title,false);
        }).toList();
        String next=sorted.size()>30 ? encode(selected.getLast()) : null;
        return new Page(selected,next);
    }

    @Transactional(readOnly=true)
    public Post get(Kind kind, UUID id, Principal principal) {
        var user=actor(principal);
        Post post;
        if (kind==Kind.BOOK) post=book(books.get(id,principal));
        else if (kind==Kind.ARTICLE) post=article(articles.visible(id,user.id()).orElseThrow(this::missing));
        else throw ApiException.localizedBadRequest("POST_KIND_INVALID","error.posts.kind_invalid");
        return decorate(post,post.userId().equals(user.id()) ? ownedSourceTitle(kind,post.sourceId(),principal)
                : sourceTitle(kind,post.sourceId(),principal),true);
    }

    @Transactional
    public Post create(Kind kind, UUID sourceId, String title, String markdown, ReviewVisibility visibility, Principal principal) {
        var user=actor(principal);
        validate(title,markdown);
        String sourceTitle=sourceTitle(kind,sourceId,principal);
        var selected=visibility==null ? ReviewVisibility.PRIVATE : visibility;
        Post saved=kind==Kind.BOOK ? book(books.create(sourceId,title.trim(),markdown,selected,principal))
                : article(articles.create(sourceId,user.id(),user.displayName(),title.trim(),markdown,selected));
        return decorate(saved,sourceTitle,true);
    }

    @Transactional
    public Post update(Kind kind, UUID id, String title, String markdown, ReviewVisibility visibility, long revision, Principal principal) {
        var user=actor(principal);
        validate(title,markdown);
        if (kind==Kind.BOOK) {
            var saved=books.update(id,title.trim(),markdown,visibility,revision,principal);
            return decorate(book(saved),ownedSourceTitle(kind,saved.bookId(),principal),true);
        }
        if (kind!=Kind.ARTICLE) throw ApiException.localizedBadRequest("POST_KIND_INVALID","error.posts.kind_invalid");
        var existing=articles.visible(id,user.id()).filter(post -> post.userId().equals(user.id())).orElseThrow(this::missing);
        String label=ownedSourceTitle(kind,existing.sourceId(),principal);
        var saved=articles.update(id,user.id(),revision,title.trim(),markdown,visibility==null ? ReviewVisibility.PRIVATE : visibility)
                .orElseThrow(() -> ApiException.localizedConflict("REVISION_CONFLICT","error.posts.revision_conflict"));
        return decorate(article(saved),label,true);
    }

    private String sourceTitle(Kind kind, UUID id, Principal principal) {
        if (kind==Kind.BOOK) return catalog.reference(id).orElseThrow(() -> ApiException.localizedNotFound("BOOK_NOT_FOUND","error.catalog.book_not_found")).title();
        if (kind==Kind.ARTICLE) return articleAccess.reference(id,principal).title();
        throw ApiException.localizedBadRequest("POST_KIND_INVALID","error.posts.kind_invalid");
    }
    private String ownedSourceTitle(Kind kind, UUID id, Principal principal) {
        try { return sourceTitle(kind,id,principal); }
        catch (ApiException unavailable) {
            if (unavailable.status().value()!=404) throw unavailable;
            return messages.get("posts.source_unavailable");
        }
    }
    private com.elexvx.humite.users.HumiteUser actor(Principal principal) {
        if (principal==null) throw ApiException.localizedForbidden("AUTH_REQUIRED","error.security.auth_required");
        return users.findByUsername(principal.getName()).orElseThrow(() -> ApiException.localizedForbidden("AUTH_REQUIRED","error.security.auth_required"));
    }
    private void validate(String title, String markdown) {
        if (title==null || title.isBlank() || title.length()>200) throw ApiException.localizedBadRequest("POST_TITLE_INVALID","error.posts.title_invalid");
        if (markdown==null || markdown.isBlank() || markdown.length()>500_000) throw ApiException.localizedBadRequest("POST_BODY_INVALID","error.posts.body_invalid");
    }
    private ApiException missing() { return ApiException.localizedNotFound("POST_NOT_FOUND","error.posts.not_found"); }
    private Post book(BookReview row) { return new Post(row.id(),Kind.BOOK,row.bookId(),null,row.userId(),row.authorName(),row.title(),row.markdown(),null,row.visibility(),row.revision(),row.createdAt(),row.updatedAt()); }
    private Post article(ArticlePostRepository.ArticlePost row) { return new Post(row.id(),Kind.ARTICLE,row.sourceId(),null,row.userId(),row.authorName(),row.title(),row.markdown(),null,row.visibility(),row.revision(),row.createdAt(),row.updatedAt()); }
    private Post decorate(Post post,String sourceTitle,boolean body) { return new Post(post.id(),post.kind(),post.sourceId(),sourceTitle,post.userId(),post.authorName(),post.title(),body?post.markdown():null,post.markdown().substring(0,Math.min(240,post.markdown().length())),post.visibility(),post.revision(),post.createdAt(),post.updatedAt()); }
    private String encode(Post post) { return Base64.getUrlEncoder().withoutPadding().encodeToString((post.createdAt()+"|"+post.id()).getBytes(StandardCharsets.UTF_8)); }
    private Cursor decode(String value) {
        if (value==null || value.isBlank()) return new Cursor(null,null);
        try {
            if(value.length()>200) throw new IllegalArgumentException();
            var parts=new String(Base64.getUrlDecoder().decode(value),StandardCharsets.UTF_8).split("\\|",-1);
            if(parts.length!=2) throw new IllegalArgumentException();
            return new Cursor(OffsetDateTime.parse(parts[0]),UUID.fromString(parts[1]));
        } catch (RuntimeException invalid) { throw ApiException.localizedBadRequest("CURSOR_INVALID","error.posts.invalid_cursor"); }
    }
    private record Cursor(OffsetDateTime time,UUID id) {}
    public record Page(List<Post> items,String nextCursor) {}
    public record Post(UUID id,Kind kind,UUID sourceId,String sourceTitle,UUID userId,String authorName,String title,
                       String markdown,String excerpt,ReviewVisibility visibility,long revision,OffsetDateTime createdAt,OffsetDateTime updatedAt) {}
}
