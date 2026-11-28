// 书籍集合统一空态容器，调用方负责区分加载、失败与确实为空。
// Shared catalog empty-state surface; callers distinguish loading, failure and genuinely empty results.
import { EmptyState } from "../ui/empty-state";
import { Stack } from "@/ui/primitives";
import type { ReactNode } from "react";
import { tokens } from "../theme/tokens";
import { useEmptyStateCopy } from "../ui/empty-state-copy";

export function BookCatalogEmptyState({ action, title }: { action?: ReactNode; title?: string }) {
  const emptyCopy = useEmptyStateCopy();
  return (
    <Stack sx={{ border: "1px dashed", borderColor: "divider", borderRadius: `${tokens.radius.lg}px`, bgcolor: "transparent", px: `${tokens.spacing[6]}px`, alignItems: "center", textAlign: "center", py: { xs: `${tokens.spacing[10]}px`, sm: `${tokens.spacing[20]}px` }, gap: `${tokens.spacing[3]}px` }}>
      <EmptyState title={title ?? emptyCopy.catalog} action={action} padded={false} />
    </Stack>
  );
}
