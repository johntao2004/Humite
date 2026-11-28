import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  isSystemUpdateBannerVisible,
  useDismissSystemUpdateMutation,
  useLocalDismissedUpdateTag,
  useSystemUpdateStatusQuery,
} from "../features/updates/useSystemUpdates";
import { formatDateTime } from "../i18n/format";
import { useI18n } from "../i18n/I18nContext";
import { Button } from "../ui/buttons";
import { Alert, Chip } from "../ui/feedback";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "../ui/overlays";
import { Box, Stack, Typography } from "../ui/primitives";
import { pageWidthSx } from "./PageHeader";
import { ReleaseNotesMarkdown } from "./ReleaseNotesMarkdown";

function isSafeExternalUrl(url: string | null | undefined): url is string {
  return Boolean(url && /^https?:\/\//i.test(url));
}

export function AdminUpdateBanner() {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const statusQuery = useSystemUpdateStatusQuery();
  const dismissMutation = useDismissSystemUpdateMutation();
  const { localDismissedTag, setLocalDismissedTag } = useLocalDismissedUpdateTag(statusQuery.user?.id);

  const [notesOpen, setNotesOpen] = useState(false);
  const [dismissError, setDismissError] = useState("");

  const status = statusQuery.data;
  const release = status?.latestRelease ?? null;

  if (!isSystemUpdateBannerVisible(status, statusQuery.canView, localDismissedTag) || !status || !release) {
    return null;
  }

  const versionLabel = release.version || release.tagName;
  const safeReleaseUrl = isSafeExternalUrl(release.htmlUrl) ? release.htmlUrl : null;

  const handleDismiss = async () => {
    setDismissError("");
    if (!statusQuery.canManage) {
      setLocalDismissedTag(release.tagName);
      return;
    }
    try {
      await dismissMutation.mutateAsync(release.tagName);
    } catch (reason) {
      setDismissError(
        reason instanceof Error && reason.message.trim()
          ? reason.message
          : t("settings.updates.banner.dismissError"),
      );
    }
  };

  return (
    <Box sx={{ ...pageWidthSx, pt: { xs: 1.5, sm: 2 } }}>
      <Alert
        severity="info"
        action={
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Button size="small" variant="outlined" onClick={() => setNotesOpen(true)}>
              {t("settings.updates.banner.viewDetails")}
            </Button>
            <Button
              size="small"
              variant="contained"
              onClick={() => navigate("/settings#system/updates")}
            >
              {t("settings.updates.releaseNotes.goToSettings")}
            </Button>
            <Button
              size="small"
              variant="text"
              disabled={dismissMutation.isPending}
              onClick={() => void handleDismiss()}
            >
              {t("settings.updates.banner.dismiss")}
            </Button>
          </Stack>
        }
      >
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <span>
            {t("settings.updates.banner.available", {
              version: versionLabel,
              currentVersion: status.currentVersion,
            })}
          </span>
          {release.prerelease && (
            <Chip size="small" color="warning" label={t("settings.updates.banner.prereleaseTag")} />
          )}
        </Stack>
      </Alert>

      {dismissError && (
        <Alert severity="error" onClose={() => setDismissError("")} sx={{ mt: 1 }}>
          {dismissError}
        </Alert>
      )}

      <Dialog open={notesOpen} onClose={() => setNotesOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>
          {t("settings.updates.releaseNotes.title", { tag: release.name || release.tagName })}
        </DialogTitle>
        <DialogContent dividers sx={{ p: { xs: 2, sm: 3 } }}>
          <Stack spacing={2}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Chip size="small" variant="outlined" label={release.tagName} />
              {release.prerelease && (
                <Chip size="small" color="warning" label={t("settings.updates.banner.prereleaseTag")} />
              )}
              {release.publishedAt && (
                <Typography variant="caption" color="text.secondary">
                  {t("settings.updates.releaseNotes.publishedAt", {
                    date: formatDateTime(release.publishedAt, locale),
                  })}
                </Typography>
              )}
            </Stack>
            <ReleaseNotesMarkdown markdown={release.body ?? ""} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ p: { xs: 2, sm: 3 } }}>
          {safeReleaseUrl && (
            <Button
              component="a"
              href={safeReleaseUrl}
              target="_blank"
              rel="noreferrer noopener"
              variant="outlined"
            >
              {t("settings.updates.releaseNotes.openOnGitHub")}
            </Button>
          )}
          <Button variant="outlined" onClick={() => setNotesOpen(false)}>
            {t("common.close")}
          </Button>
          <Button
            variant="contained"
            onClick={() => {
              setNotesOpen(false);
              navigate("/settings#system/updates");
            }}
          >
            {t("settings.updates.releaseNotes.goToSettings")}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
