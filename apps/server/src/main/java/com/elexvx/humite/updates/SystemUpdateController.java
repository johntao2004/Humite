package com.elexvx.humite.updates;

import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.updates.SystemUpdateModels.SettingsUpdateCommand;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStatusView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.users.HumiteUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.security.Principal;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Admin-only REST endpoints for system update status, configuration, manual checks, and self-upgrades.
 */
@RestController
@Profile("api")
@RequestMapping("/api/v1/system-updates")
@PreAuthorize("hasAnyRole('OWNER','ADMIN')")
public class SystemUpdateController {
    private final SystemUpdateService service;
    private final RolePermissionService permissions;

    public SystemUpdateController(SystemUpdateService service, RolePermissionService permissions) {
        this.service = service;
        this.permissions = permissions;
    }

    @GetMapping("/status")
    SystemUpdateStatusView status(Principal principal) {
        permissions.require(principal, "settings.updates.view");
        return service.status();
    }

    @PutMapping("/settings")
    SystemUpdateStatusView updateSettings(@Valid @RequestBody UpdateSettingsRequest input, Principal principal) {
        HumiteUser actor = manageActor(principal);
        return service.updateSettings(
                new SettingsUpdateCommand(input.autoCheckEnabled(), input.channel(), input.checkIntervalHours()),
                actor
        );
    }

    @PostMapping("/check")
    SystemUpdateStatusView checkNow(Principal principal) {
        HumiteUser actor = manageActor(principal);
        return service.checkNow(actor);
    }

    @PostMapping("/dismiss")
    SystemUpdateStatusView dismiss(@Valid @RequestBody DismissUpdateRequest input, Principal principal) {
        HumiteUser actor = manageActor(principal);
        return service.dismiss(input.tagName(), actor);
    }

    @PostMapping("/upgrade")
    ResponseEntity<UpgradeJobView> triggerUpgrade(
            @Valid @RequestBody(required = false) TriggerUpgradeRequest input,
            Principal principal) {
        HumiteUser actor = manageActor(principal);
        String targetTag = input == null ? null : input.targetTag();
        return ResponseEntity.accepted().body(service.triggerUpgrade(targetTag, actor));
    }

    @GetMapping("/upgrade/current")
    CurrentUpgradeResponse currentUpgrade(Principal principal) {
        permissions.require(principal, "settings.updates.view");
        return new CurrentUpgradeResponse(service.currentUpgrade().orElse(null));
    }

    private HumiteUser manageActor(Principal principal) {
        permissions.require(principal, "settings.updates.manage");
        return permissions.actor(principal);
    }

    public record UpdateSettingsRequest(
            Boolean autoCheckEnabled,
            @Size(max = 32) String channel,
            Integer checkIntervalHours) {
    }

    public record DismissUpdateRequest(@Size(max = 100) String tagName) {
    }

    public record TriggerUpgradeRequest(@Size(max = 100) String targetTag) {
    }

    public record CurrentUpgradeResponse(UpgradeJobView job) {
    }
}
