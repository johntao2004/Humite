package com.elexvx.humite.auth;
import java.security.Principal;
import java.util.List;
import org.springframework.context.annotation.Profile;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
@RestController @Profile("api") @RequestMapping("/api/v1")
public class RolePermissionController {
    private final RolePermissionService permissions;
    public RolePermissionController(RolePermissionService permissions) { this.permissions = permissions; }
    @GetMapping("/auth/permissions") public RolePermissionService.Snapshot current(Principal principal) { return permissions.snapshot(principal); }
    @GetMapping("/role-permissions") @PreAuthorize("isAuthenticated()")
    public RolePermissionService.Policy policy() { return permissions.policy(); }
    @GetMapping("/role-permissions/definitions") @PreAuthorize("isAuthenticated()")
    public List<RolePermissionService.Definition> definitions() { return permissions.definitions(); }
    @PutMapping("/role-permissions") @PreAuthorize("isAuthenticated()")
    public RolePermissionService.Policy update(@RequestBody RolePermissionService.Policy input, Principal principal) { return permissions.update(input, principal); }
}
