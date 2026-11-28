import type { DeepMessageSchema } from "../../types";
import type zhCommon from "../zh-CN/common";

const common = {
  appName: "Humite",
  defaultSiteTagline: "Digital Library",
  defaultSiteDescription: "Your private NAS digital library",
  loading: "Loading",
  openingLibrary: "Opening library…",
  openingPage: "Opening page…",
  backHome: "Back to home",
  back: "Back",
  authCoverAlt: "Autumn lakeside mountain study",
  retry: "Retry",
  retrying: "Retrying…",
  refresh: "Refresh",
  clear: "Clear",
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  close: "Close",
  breadcrumbs: "Breadcrumbs",
  locales: {
    zhCN: "简体中文",
    en: "English",
    auto: "Auto",
  },
} satisfies DeepMessageSchema<typeof zhCommon>;

export default common;
