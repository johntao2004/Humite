package com.elexvx.humite.auth;

import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.users.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.security.Principal;
import java.util.Locale;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile("api")
@RequestMapping("/api/v1")
// 区分站点所有者 SMTP 管理与个人邮箱恢复接口，并在邮件相关入口执行限流。
// Separates owner SMTP management from personal recovery endpoints and rate-limits mail-related entry points.
public class RecoveryController {
    private final MailService mail;
    private final RecoveryService recovery;
    private final UserRepository users;
    private final LoginRateLimiter limiter;
    private final HumiteMessages messages;

    public RecoveryController(MailService mail, RecoveryService recovery, UserRepository users, LoginRateLimiter limiter) {
        this(mail, recovery, users, limiter, (HumiteMessages) null);
    }

    @Autowired
    public RecoveryController(
            MailService mail,
            RecoveryService recovery,
            UserRepository users,
            LoginRateLimiter limiter,
            ObjectProvider<HumiteMessages> messagesProvider) {
        this(mail, recovery, users, limiter, messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    RecoveryController(
            MailService mail,
            RecoveryService recovery,
            UserRepository users,
            LoginRateLimiter limiter,
            HumiteMessages messages) {
        this.mail = mail;
        this.recovery = recovery;
        this.users = users;
        this.limiter = limiter;
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
    }

    @GetMapping("/mail/settings") @PreAuthorize("isAuthenticated()")
    MailService.Settings settings() { return mail.settings(); }
    @PutMapping("/mail/settings") @PreAuthorize("isAuthenticated()")
    MailService.Settings save(@Valid @RequestBody MailService.Settings input) { return mail.save(input); }
    @PostMapping("/mail/test") @PreAuthorize("isAuthenticated()")
    void test(@Valid @RequestBody EmailInput input, HttpServletRequest req) {
        limit("test:" + req.getRemoteAddr());
        mail.send(input.email(), messages.get("mail.test.subject"), messages.get("mail.test.body"));
    }
    @GetMapping("/auth/recovery-email")
    Map<String,String> email(Principal p) { return Map.of("email",recovery.email(users.findByUsername(p.getName()).orElseThrow().id())); }
    @PostMapping("/auth/recovery-email")
    void bind(@Valid @RequestBody BindInput input, Principal p, HttpServletRequest req) {
        limit("bind:"+req.getRemoteAddr()); recovery.bind(users.findByUsername(p.getName()).orElseThrow(),input.email(),input.password());
    }
    @PostMapping("/auth/recovery/request")
    void request(@Valid @RequestBody EmailInput input, HttpServletRequest req) {
        limit("request-ip:"+req.getRemoteAddr()); limit("request-email:"+input.email().trim().toLowerCase(java.util.Locale.ROOT)); recovery.request(input.email());
    }
    @PostMapping("/auth/recovery/verify")
    void verify(@Valid @RequestBody TokenInput input, HttpServletRequest req) {
        limit("verify:"+req.getRemoteAddr()); recovery.consume(input.token(),"BIND",null);
    }
    @PostMapping("/auth/recovery/reset")
    void reset(@Valid @RequestBody ResetInput input, HttpServletRequest req) {
        limit("reset:"+req.getRemoteAddr()); recovery.consume(input.token(),"RESET",input.password());
    }
    @GetMapping("/auth/recovery/options")
    RecoveryService.RecoveryOptions options() {
        return recovery.options();
    }
    @PostMapping("/auth/recovery/two-factor/reset")
    ResponseEntity<Void> resetWithTwoFactor(@Valid @RequestBody TwoFactorResetInput input, HttpServletRequest req) {
        String ipKey = "2fa-reset-ip:" + req.getRemoteAddr();
        String userKey = "2fa-reset:" + req.getRemoteAddr() + ":" + input.username().trim().toLowerCase(Locale.ROOT);
        limiter.checkTwoFactorRecovery(ipKey);
        limiter.checkTwoFactorRecovery(userKey);
        try {
            recovery.resetWithTwoFactor(input.username(), input.code(), input.recovery(), input.newPassword());
            limiter.success(userKey);
            return ResponseEntity.noContent().build();
        } catch (ApiException error) {
            if ("PASSWORD_POLICY_VIOLATION".equals(error.code())) {
                limiter.success(userKey);
            } else if (!"TWO_FACTOR_UNCONFIGURED".equals(error.code())
                    && !"TWO_FACTOR_RATE_LIMITED".equals(error.code())) {
                limiter.failure(ipKey);
                limiter.failure(userKey);
            }
            throw error;
        }
    }
    private void limit(String key) { limiter.consumeRecovery(key); }
    public record EmailInput(@NotBlank @Email @Size(max=320) String email) {}
    public record BindInput(@NotBlank @Email @Size(max=320) String email,@NotBlank @Size(max=200) String password) {}
    public record TokenInput(@NotBlank @Size(max=100) String token) {}
    public record ResetInput(@NotBlank @Size(max=100) String token,
            @NotBlank @Size(max = PasswordPolicyService.MAX_PASSWORD_LENGTH) String password) {}
    public record TwoFactorResetInput(
            @NotBlank @Size(max = 80) String username,
            @NotBlank @Size(max = 80) String code,
            boolean recovery,
            @NotBlank @Size(max = PasswordPolicyService.MAX_PASSWORD_LENGTH) String newPassword) {}
}
