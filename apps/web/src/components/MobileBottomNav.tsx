import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Box } from "@/ui/primitives";
import { useI18n } from "../i18n/I18nContext";

export interface MobileBottomNavItem {
  label: string;
  path: string;
  icon: ReactNode;
  active: boolean;
  badge?: boolean;
}

export function MobileBottomNav({ items }: { items: MobileBottomNavItem[] }) {
  const { t } = useI18n();
  if (items.length === 0) return null;
  return (
    <Box component="nav" aria-label={t("nav.mobileBottomAriaLabel")} className="bk-mobile-bottom-nav">
      {items.map((item) => (
        <Link
          key={item.path}
          to={item.path}
          aria-current={item.active ? "page" : undefined}
          className={`bk-mobile-bottom-nav__item${item.active ? " bk-mobile-bottom-nav__item--active" : ""}`}
        >
          <span className="bk-mobile-bottom-nav__icon" aria-hidden="true">
            {item.icon}
            {item.badge && <span aria-hidden="true" className="bk-update-dot bk-update-dot--mobile" />}
          </span>
          <span className="bk-mobile-bottom-nav__label">{item.label}</span>
        </Link>
      ))}
    </Box>
  );
}
