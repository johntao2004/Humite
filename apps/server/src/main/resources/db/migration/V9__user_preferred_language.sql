ALTER TABLE app_users
    ADD COLUMN preferred_language character varying(16);

ALTER TABLE app_users
    ADD CONSTRAINT app_users_preferred_language_check
    CHECK (preferred_language IN ('zh-CN', 'en'));
