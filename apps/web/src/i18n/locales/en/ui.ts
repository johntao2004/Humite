import type { DeepMessageSchema } from "../../types";
import type zhUi from "../zh-CN/ui";

const ui = {
  publicationDate: {
    label: "Publication Date",
    placeholder: "Select month",
    clearAriaLabel: "Clear {label}",
  },
  pagination: {
    total: "{total} items",
  },
  emptyState: {
    catalog: "No books yet",
    readingNotes: "No reading notes yet",
    booklists: "No booklists yet",
    categories: "No categories yet",
    recycleBin: "Recycle bin is empty",
    matchingBooks: "No matching books found",
    annotations: "No annotations yet",
  },
  verification: {
    otpLabel: "6-digit verification code",
    recoveryCodeLabel: "32-character backup code",
  },
} satisfies DeepMessageSchema<typeof zhUi>;

export default ui;
