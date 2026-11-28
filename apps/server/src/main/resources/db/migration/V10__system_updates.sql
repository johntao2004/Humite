CREATE TABLE system_update_state (
    id integer NOT NULL,
    auto_check_enabled boolean NOT NULL DEFAULT true,
    channel character varying(16) NOT NULL DEFAULT 'STABLE',
    check_interval_hours integer NOT NULL DEFAULT 24,
    last_checked_at timestamp with time zone,
    check_lease_until timestamp with time zone,
    last_check_status character varying(32) NOT NULL DEFAULT 'IDLE',
    last_error_code character varying(64),
    last_error_detail text,
    rate_limit_reset_at timestamp with time zone,
    last_etag character varying(255),
    latest_tag character varying(100),
    latest_version character varying(100),
    latest_name character varying(240),
    latest_notes text,
    latest_html_url text,
    latest_prerelease boolean NOT NULL DEFAULT false,
    latest_published_at timestamp with time zone,
    dismissed_tag character varying(100),
    updated_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT system_update_state_pkey PRIMARY KEY (id),
    CONSTRAINT system_update_state_id_check CHECK (id = 1),
    CONSTRAINT system_update_state_channel_check CHECK (channel IN ('STABLE', 'PRERELEASE')),
    CONSTRAINT system_update_state_interval_check CHECK (check_interval_hours >= 1 AND check_interval_hours <= 168),
    CONSTRAINT system_update_state_status_check CHECK (
        last_check_status IN (
            'IDLE',
            'UP_TO_DATE',
            'UPDATE_AVAILABLE',
            'RATE_LIMITED',
            'TIMEOUT',
            'UNAVAILABLE',
            'INVALID_RESPONSE'
        )
    )
);

INSERT INTO system_update_state(id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE system_upgrade_jobs (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    target_tag character varying(100) NOT NULL,
    target_version character varying(100) NOT NULL,
    from_version character varying(100) NOT NULL,
    channel character varying(16) NOT NULL,
    strategy character varying(32) NOT NULL,
    status character varying(24) NOT NULL,
    stage character varying(64) NOT NULL,
    progress_percent integer NOT NULL DEFAULT 0,
    message text,
    error_code character varying(64),
    error_detail text,
    manual_steps jsonb NOT NULL DEFAULT '[]'::jsonb,
    requested_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
    started_at timestamp with time zone NOT NULL DEFAULT now(),
    completed_at timestamp with time zone,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT system_upgrade_jobs_pkey PRIMARY KEY (id),
    CONSTRAINT system_upgrade_jobs_channel_check CHECK (channel IN ('STABLE', 'PRERELEASE')),
    CONSTRAINT system_upgrade_jobs_strategy_check CHECK (
        strategy IN ('DOCKER_SOCKET', 'LOCAL_COMMAND', 'SIMULATED', 'RESTRICTED')
    ),
    CONSTRAINT system_upgrade_jobs_status_check CHECK (
        status IN ('PENDING', 'CHECKING', 'PULLING', 'APPLYING', 'RESTARTING', 'SUCCEEDED', 'FAILED', 'BLOCKED')
    ),
    CONSTRAINT system_upgrade_jobs_progress_check CHECK (progress_percent >= 0 AND progress_percent <= 100)
);

CREATE UNIQUE INDEX ux_system_upgrade_jobs_single_active
    ON system_upgrade_jobs ((1))
    WHERE status IN ('PENDING', 'CHECKING', 'PULLING', 'APPLYING', 'RESTARTING');

CREATE INDEX ix_system_upgrade_jobs_started_at
    ON system_upgrade_jobs (started_at DESC, id DESC);
