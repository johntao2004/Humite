const ui = {
  publicationDate: {
    label: "出版日期",
    placeholder: "请选择年月",
    clearAriaLabel: "清除{label}",
  },
  pagination: {
    total: "共 {total} 条",
  },
  emptyState: {
    catalog: "暂无书籍",
    readingNotes: "暂无阅读笔记",
    booklists: "暂无书单",
    categories: "暂无分类",
    recycleBin: "回收站为空",
    matchingBooks: "未找到匹配的书籍",
    annotations: "暂无批注",
  },
  verification: {
    otpLabel: "6 位动态验证码",
    recoveryCodeLabel: "32 位备用验证码",
  },
} as const;

export default ui;
