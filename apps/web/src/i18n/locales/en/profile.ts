import type { DeepMessageSchema } from "../../types";
import type zhProfile from "../zh-CN/profile";

const profile = {
  title: "Profile",
  accountSection: "Account Details",
  roleLabel: "Role: {role}",
  roles: {
    OWNER: "Owner",
    ADMIN: "Administrator",
    MEMBER: "Member",
    GUEST: "Guest",
  },
  username: "Username",
  usernameHelper: "3–80 letters, digits, dots, underscores, or hyphens; use the new username on next sign-in.",
  displayName: "Display Name",
  currentPassword: "Current Password (to confirm changes)",
  saved: "Account profile saved.",
  saveError: "Failed to save. Please try again.",
  language: {
    sectionTitle: "Language Preference",
    label: "Interface Language",
    helper: "Choose your preferred interface and API language. Auto follows your browser language and the site default.",
    saved: "Language preference saved.",
    saveError: "Unable to save language preference. Please try again.",
  },
  passwordSection: "Sign-in Password",
  passwordDescription: "Your current password is required to change your password.",
  twoFactor: {
    sectionTitle: "Two-Factor Authentication (2FA)",
    description: "Bind a 6-digit authenticator app for sign-in verification, Vault access, and password reset when email recovery is unavailable.",
    loading: "Loading two-factor status…",
    loadError: "Unable to load two-factor status. Please refresh and try again.",
    notConfigured: "Authenticator service is not configured (missing HUMITE_TWO_FACTOR_ENCRYPTION_KEY). Please contact the site owner.",
    boundStatus: "Authenticator bound.",
    unboundStatus: "No authenticator bound yet.",
    loginPolicyActiveHint: "Sign-in two-factor verification is currently enabled for this site.",
    backupIntro: "Use a backup code if your authenticator is unavailable. Each code works once and is shown only here—store them safely.",
    savedBackupDone: "I Have Saved Backup Codes",
    reboundNotice: "Previous authenticator removed. Scan a new QR code below to rebind.",
    actionFailed: "Operation failed. Please try again.",
  },
} satisfies DeepMessageSchema<typeof zhProfile>;

export default profile;
