import { useEffect, useMemo, useState } from "react";
import type { TablePaginationConfig } from "antd/es/table";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n } from "../i18n/I18nContext";
import { translate } from "../i18n/messages";
import { DEFAULT_LOCALE, type AppLocale } from "../i18n/types";

export function getTablePaginationDefaults(locale: AppLocale = DEFAULT_LOCALE): TablePaginationConfig {
  return {
    defaultPageSize: 5,
    pageSizeOptions: [5, 10, 20, 50],
    showSizeChanger: true,
    showQuickJumper: true,
    showLessItems: true,
    hideOnSinglePage: false,
    responsive: true,
    placement: ["bottomEnd"],
    showTotal: (total) => translate(locale, "ui.pagination.total", { total }),
  };
}

/** Shared native Ant Design pager for tables and their mobile card presentations. */
export const tablePaginationDefaults: TablePaginationConfig = {
  ...getTablePaginationDefaults(DEFAULT_LOCALE),
  showTotal: (total) => translate(getActiveLocale(), "ui.pagination.total", { total }),
};

export function useTablePaginationDefaults(): TablePaginationConfig {
  const { locale } = useI18n();
  return useMemo(() => getTablePaginationDefaults(locale), [locale]);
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
