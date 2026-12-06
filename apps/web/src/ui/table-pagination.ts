import { useEffect, useMemo, useState } from "react";
import type { TablePaginationConfig } from "antd/es/table";
import { DEFAULT_LOCALE, type AppLocale } from "../i18n/types";

export function getTablePaginationDefaults(_locale: AppLocale = DEFAULT_LOCALE): TablePaginationConfig {
  return {
    defaultPageSize: 5,
    pageSizeOptions: [5, 10, 20, 50],
    showSizeChanger: true,
    showQuickJumper: true,
    showLessItems: true,
    hideOnSinglePage: false,
    responsive: true,
    placement: ["bottomEnd"],
  };
}

/** Shared native Ant Design pager for tables and their mobile card presentations. */
export const tablePaginationDefaults: TablePaginationConfig = {
  ...getTablePaginationDefaults(DEFAULT_LOCALE),
};

export function useTablePaginationDefaults(): TablePaginationConfig {
  return useMemo(() => getTablePaginationDefaults(), []);
}

export function paginationControlProps({ placement: _placement, position: _position, ...props }: TablePaginationConfig) { return props; }

export function useTablePagination(total: number, initialPageSize = 5) {
  const defaults = useTablePaginationDefaults();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  useEffect(() => { if (page !== current) setPage(current); }, [current, page]);
  const pagination: TablePaginationConfig = { ...defaults, current, pageSize, total,
    onChange: (next, size) => { setPage(size === pageSize ? next : 1); setPageSize(size); } };
  return { pagination, offset: (current - 1) * pageSize, pageSize };
}
