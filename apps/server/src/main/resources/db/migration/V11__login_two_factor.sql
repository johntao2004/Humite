ALTER TABLE security_settings
    ADD COLUMN login_two_factor_enabled boolean NOT NULL DEFAULT false,
    ADD COLUMN login_two_factor_revision bigint NOT NULL DEFAULT 0;
