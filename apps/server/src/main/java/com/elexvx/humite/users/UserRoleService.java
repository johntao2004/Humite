package com.elexvx.humite.users;
import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import java.security.Principal;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
@Service
public class UserRoleService {
    private final UserRepository users;
    private final AuditService audit;
    public UserRoleService(UserRepository users, AuditService audit) { this.users = users; this.audit = audit; }
    @Transactional public HumiteUser change(UUID id, UserRole expectedRole, UserRole role, Principal principal) {
        var actor = users.findByUsername(principal.getName()).orElseThrow();
        var target = users.findById(id)
                .orElseThrow(() -> ApiException.localizedNotFound("USER_NOT_FOUND", "error.user.not_found"));
        if (actor.role() != UserRole.OWNER || actor.status() != UserStatus.ACTIVE) {
            throw ApiException.localizedForbidden("OWNER_REQUIRED", "error.user.owner_required_role_change");
        }
        if (target.role() == UserRole.OWNER || role == UserRole.OWNER || actor.id().equals(id)) {
            throw ApiException.localizedForbidden("OWNER_ROLE_FIXED", "error.user.owner_role_fixed_entry");
        }
        var updated = users.changeRole(id, expectedRole, role);
        audit.record(actor.id(), "USER_ROLE_CHANGED", "USER", id.toString(), null, null, null, null, "SUCCEEDED", "{\"from\":\"" + expectedRole.name() + "\",\"to\":\"" + role.name() + "\"}");
        return updated;
    }
}
