package com.elexvx.humite.auth;
import com.elexvx.humite.users.*;
import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.security.crypto.password.PasswordEncoder;
@Service
@org.springframework.context.annotation.Profile("api")
public class RegistrationService {
 private final RegistrationPolicyRepository policy;
 private final UserRepository users;
 private final PasswordEncoder passwords;
 private final AuditService audit;
 private final PasswordPolicyService passwordPolicy;
 public RegistrationService(RegistrationPolicyRepository policy, UserRepository users, PasswordEncoder passwords, AuditService audit, com.elexvx.humite.auth.PasswordPolicyService passwordPolicy) { this.policy=policy; this.users=users; this.passwords=passwords; this.audit=audit; this.passwordPolicy=passwordPolicy; }
 public boolean enabled() { return policy.enabled() && users.findOwner().isPresent(); }
 @Transactional
 public void configure(String username, boolean enabled) {
  var actor=users.findByUsername(username).orElseThrow(() -> ApiException.localizedForbidden("OWNER_REQUIRED","error.registration.owner_required"));
  if(actor.role()!=UserRole.OWNER) throw ApiException.localizedForbidden("OWNER_REQUIRED","error.registration.owner_required");
  policy.lock(); policy.update(enabled);
  audit.record(actor.id(),"REGISTRATION_POLICY_CHANGED","SECURITY","registration",null,null,null,null,"SUCCEEDED","{\"enabled\":"+enabled+"}");
 }
 // 持锁读取注册策略后只创建 MEMBER；客户端不能指定更高角色。
 // Registration locks the policy and creates only MEMBER accounts; clients cannot select a higher role.
 @Transactional
 public void register(String username, String nickname, String password) {
  if(!policy.lock() || users.findOwner().isEmpty()) throw ApiException.localizedForbidden("REGISTRATION_CLOSED","error.registration.closed");
  if(users.findByUsername(username).isPresent()) throw ApiException.localizedConflict("USERNAME_TAKEN","error.registration.username_taken");
  passwordPolicy.validate(password);
  var user=users.create(username,nickname,passwords.encode(password),UserRole.MEMBER,false);
  audit.record(user.id(),"USER_REGISTERED","USER",user.id().toString(),null,null,null,null,"SUCCEEDED",null);
 }
}
