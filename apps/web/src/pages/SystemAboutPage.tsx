import packageJson from "../../package.json";
import { SectionHeader } from "../components/PageHeader";
import { useI18n } from "../i18n/I18nContext";
import { useSiteSettings } from "../site/site-settings";
import { Button } from "../ui/buttons";
import { Chip } from "../ui/feedback";
import {
  BugReportOutlined,
  CopyrightOutlined,
  GitHubOutlined,
  MailOutlined,
  OpenInNewOutlined,
} from "../ui/icons";
import { Stack, Typography } from "../ui/primitives";
import "./settings-page.css";

const REPOSITORY_SLUG = "johntao2004/Humite";
const AUTHOR_NAME = "John Tao";
const AUTHOR_URL = "https://github.com/johntao2004";
const REPOSITORY_URL = `https://github.com/${REPOSITORY_SLUG}`;
const ISSUES_URL = `${REPOSITORY_URL}/issues`;
const LICENSE_URL = `${REPOSITORY_URL}/blob/main/LICENSE`;
const FONT_SOURCES_URL = `${REPOSITORY_URL}/blob/main/apps/web/public/fonts/FONT_SOURCES.md`;

export function SystemAboutPage() {
  const { t } = useI18n();
  const site = useSiteSettings();
  const versionLabel = `v${packageJson.version}`;
  const siteContactEmail = site.contactEmail.trim();
  const siteCopyright = site.copyright.trim();

  return (
    <Stack className="bk-settings-stack">
      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader
          title={t("settings.about.overview.cardTitle")}
          description={t("settings.about.overview.description")}
        />

        <div className="bk-settings-field-grid">
          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">
              {t("settings.about.overview.softwareLabel")}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Typography variant="subtitle1" component="span">
                {t("settings.about.overview.softwareName")}
              </Typography>
              <Chip size="small" variant="outlined" label={versionLabel} />
            </Stack>
          </Stack>

          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">
              {t("settings.about.overview.licenseLabel")}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
              <Chip size="small" variant="outlined" label={t("settings.about.overview.licenseValue")} />
            </Stack>
          </Stack>

          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">
              {t("settings.about.overview.authorLabel")}
            </Typography>
            <Typography variant="body2">
              <a
                className="bk-settings-about-link"
                href={AUTHOR_URL}
                target="_blank"
                rel="noreferrer noopener"
              >
                {AUTHOR_NAME}
              </a>
            </Typography>
          </Stack>

          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">
              {t("settings.about.overview.repositoryLabel")}
            </Typography>
            <Typography variant="body2">
              <a
                className="bk-settings-about-link"
                href={REPOSITORY_URL}
                target="_blank"
                rel="noreferrer noopener"
              >
                {REPOSITORY_SLUG}
              </a>
            </Typography>
          </Stack>
        </div>
      </Stack>

      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader
          title={t("settings.about.contact.cardTitle")}
          description={t("settings.about.contact.description")}
        />

        <div className="bk-settings-toggle-list">
          <div className="bk-settings-about-row">
            <div className="bk-settings-about-row-meta">
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {t("settings.about.contact.githubRepoTitle")}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t("settings.about.contact.githubRepoDesc")}
              </Typography>
            </div>
            <Button
              size="small"
              variant="outlined"
              component="a"
              href={REPOSITORY_URL}
              target="_blank"
              rel="noreferrer noopener"
              startIcon={<GitHubOutlined />}
            >
              {t("settings.about.contact.githubRepoAction")}
            </Button>
          </div>

          <div className="bk-settings-about-row">
            <div className="bk-settings-about-row-meta">
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {t("settings.about.contact.issuesTitle")}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t("settings.about.contact.issuesDesc")}
              </Typography>
            </div>
            <Button
              size="small"
              variant="outlined"
              component="a"
              href={ISSUES_URL}
              target="_blank"
              rel="noreferrer noopener"
              startIcon={<BugReportOutlined />}
            >
              {t("settings.about.contact.issuesAction")}
            </Button>
          </div>

          <div className="bk-settings-about-row">
            <div className="bk-settings-about-row-meta">
              <Typography variant="body2" sx={{ fontWeight: 500 }}>
                {t("settings.about.contact.authorProfileTitle")}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t("settings.about.contact.authorProfileDesc")}
              </Typography>
            </div>
            <Button
              size="small"
              variant="outlined"
              component="a"
              href={AUTHOR_URL}
              target="_blank"
              rel="noreferrer noopener"
              startIcon={<OpenInNewOutlined />}
            >
              {t("settings.about.contact.authorProfileAction")}
            </Button>
          </div>

          {siteContactEmail && (
            <div className="bk-settings-about-row">
              <div className="bk-settings-about-row-meta">
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  {t("settings.about.contact.siteEmailTitle")}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {siteContactEmail} · {t("settings.about.contact.siteEmailDesc")}
                </Typography>
              </div>
              <Button
                size="small"
                variant="outlined"
                component="a"
                href={`mailto:${siteContactEmail}`}
                startIcon={<MailOutlined />}
              >
                {t("settings.about.contact.siteEmailAction")}
              </Button>
            </div>
          )}
        </div>
      </Stack>

      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader title={t("settings.about.copyright.cardTitle")} />

        <Stack spacing={1}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <CopyrightOutlined fontSize="small" color="text.secondary" />
            <Typography variant="subtitle1" component="span">
              {t("settings.about.copyright.statement")}
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {t("settings.about.copyright.licenseSummary")}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t("settings.about.copyright.thirdPartySummary")}
          </Typography>
        </Stack>

        {siteCopyright && (
          <Stack spacing={0.5}>
            <Typography variant="caption" color="text.secondary">
              {t("settings.about.copyright.siteCopyrightLabel")}
            </Typography>
            <Typography variant="body2">{siteCopyright}</Typography>
          </Stack>
        )}

        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <Button
            size="small"
            variant="outlined"
            component="a"
            href={LICENSE_URL}
            target="_blank"
            rel="noreferrer noopener"
            startIcon={<OpenInNewOutlined />}
          >
            {t("settings.about.copyright.viewLicense")}
          </Button>
          <Button
            size="small"
            variant="outlined"
            component="a"
            href={FONT_SOURCES_URL}
            target="_blank"
            rel="noreferrer noopener"
            startIcon={<OpenInNewOutlined />}
          >
            {t("settings.about.copyright.viewFontNotices")}
          </Button>
        </Stack>
      </Stack>
    </Stack>
  );
}
