const nav = {
  ariaLabel: "全站导航",
  mobileBottomAriaLabel: "底部导航",
  mobileSubnavAriaLabel: "分区导航",
  top: {
    library: "藏书楼",
    discover: "发现",
    articles: "文章",
    notes: "阅读笔记",
    vault: "加密书库",
  },
  mobile: {
    library: "藏书",
    discover: "发现",
    articles: "文章",
    notes: "笔记",
    vault: "加密库",
    settings: "设置",
    threeD: "3D",
    profile: "我的",
  },
  librarySub: {
    allBooks: "全部藏书",
    overview: "书库概览",
    knowledgeGraph: "知识图谱",
    virtualLibrary: "3D 书库",
  },
  notesSub: {
    allNotes: "全部笔记",
    bookNotes: "书籍笔记",
    articleNotes: "文章笔记",
  },
  search: {
    placeholder: "搜索书籍、文章、笔记、书单",
    openAriaLabel: "展开搜索",
    closeAriaLabel: "关闭搜索",
  },
  account: {
    menuAriaLabel: "账户菜单",
    profile: "个人信息",
    vault: "加密书库",
    settings: "管理设置",
    logout: "退出登录",
    logoutFailed: "退出失败，请重试。",
    login: "登录",
  },
  language: {
    ariaLabel: "切换界面语言",
    autoTitle: "自动 · {label}",
    switchFailed: "无法切换语言，请重试。",
  },
  theme: {
    ariaLabel: "切换全站主题",
    followSystem: "跟随系统",
    followSystemTitle: "跟随系统 · {label}",
    options: {
      PAPER: "纸张",
      WHITE: "明亮",
      NIGHT: "夜间",
    },
  },
} as const;

export default nav;
