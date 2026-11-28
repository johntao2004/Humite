import type { DeepMessageSchema } from "../../types";
import type zhNav from "../zh-CN/nav";

const nav = {
  ariaLabel: "Site navigation",
  mobileBottomAriaLabel: "Bottom navigation",
  mobileSubnavAriaLabel: "Section navigation",
  top: {
    library: "Library",
    discover: "Discover",
    articles: "Articles",
    notes: "Reading Notes",
    vault: "Vault",
  },
  mobile: {
    library: "Library",
    discover: "Discover",
    articles: "Articles",
    notes: "Notes",
    vault: "Vault",
    settings: "Settings",
    threeD: "3D",
    profile: "Me",
  },
  librarySub: {
    allBooks: "All Books",
    overview: "Overview",
    knowledgeGraph: "Knowledge Graph",
    virtualLibrary: "3D Library",
  },
  notesSub: {
    allNotes: "All Notes",
    bookNotes: "Book Notes",
    articleNotes: "Article Notes",
  },
  search: {
    placeholder: "Search books, articles, notes, booklists",
    openAriaLabel: "Open search",
    closeAriaLabel: "Close search",
  },
  account: {
    menuAriaLabel: "Account menu",
    profile: "Profile",
    vault: "Vault",
    settings: "Settings",
    logout: "Sign out",
    logoutFailed: "Sign out failed. Please try again.",
    login: "Sign in",
  },
  language: {
    ariaLabel: "Switch language",
    autoTitle: "Auto · {label}",
    switchFailed: "Unable to switch language. Please try again.",
  },
  theme: {
    ariaLabel: "Switch site theme",
    followSystem: "Follow system",
    followSystemTitle: "Follow system · {label}",
    options: {
      PAPER: "Paper",
      WHITE: "Bright",
      NIGHT: "Night",
    },
  },
} satisfies DeepMessageSchema<typeof zhNav>;

export default nav;
