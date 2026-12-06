package com.elexvx.humite.catalog.knowledge;

import java.security.Principal;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/knowledge")
// 知识图谱读取与显式生成入口；生成权限由 RBAC 策略控制。
// Endpoints for graph reads and explicit generation; generation access follows RBAC grants.
public class KnowledgeController {
    private final KnowledgeService service;
    public KnowledgeController(KnowledgeService service) { this.service = service; }
    @GetMapping
    public KnowledgeList list(Principal principal) { return new KnowledgeList(service.list(principal)); }
    @PostMapping("/books/{bookId}/generate")
    @PreAuthorize("isAuthenticated()")
    public KnowledgeList generate(@PathVariable UUID bookId) { service.generate(bookId); return new KnowledgeList(service.list()); }
    public record KnowledgeList(List<KnowledgeRepository.KnowledgeBook> items) {}
}
