-- Allow deleting non-owner user accounts without breaking shared library or audit records.
ALTER TABLE book_cover_assets ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE book_uploads ALTER COLUMN requested_by DROP NOT NULL;
ALTER TABLE file_operations ALTER COLUMN requested_by DROP NOT NULL;
ALTER TABLE file_versions ALTER COLUMN created_by DROP NOT NULL;
ALTER TABLE metadata_provider_settings ALTER COLUMN updated_by DROP NOT NULL;
ALTER TABLE reader_fonts ALTER COLUMN uploaded_by DROP NOT NULL;
ALTER TABLE recycle_bin_entries ALTER COLUMN deleted_by DROP NOT NULL;

ALTER TABLE ai_provider_settings
    DROP CONSTRAINT ai_provider_settings_updated_by_fkey,
    ADD CONSTRAINT ai_provider_settings_updated_by_fkey
        FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE ai_settings
    DROP CONSTRAINT ai_settings_updated_by_fkey,
    ADD CONSTRAINT ai_settings_updated_by_fkey
        FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE audit_events
    DROP CONSTRAINT audit_events_actor_id_fkey,
    ADD CONSTRAINT audit_events_actor_id_fkey
        FOREIGN KEY (actor_id) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE book_categories
    DROP CONSTRAINT book_categories_created_by_fkey,
    ADD CONSTRAINT book_categories_created_by_fkey
        FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE book_cover_assets
    DROP CONSTRAINT book_cover_assets_created_by_fkey,
    ADD CONSTRAINT book_cover_assets_created_by_fkey
        FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE book_uploads
    DROP CONSTRAINT book_uploads_requested_by_fkey,
    ADD CONSTRAINT book_uploads_requested_by_fkey
        FOREIGN KEY (requested_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE categories
    DROP CONSTRAINT categories_created_by_fkey,
    ADD CONSTRAINT categories_created_by_fkey
        FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE display_catalog_entries
    DROP CONSTRAINT display_catalog_entries_created_by_fkey,
    ADD CONSTRAINT display_catalog_entries_created_by_fkey
        FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE file_operation_previews
    DROP CONSTRAINT file_operation_previews_requested_by_fkey,
    ADD CONSTRAINT file_operation_previews_requested_by_fkey
        FOREIGN KEY (requested_by) REFERENCES app_users(id) ON DELETE CASCADE;

ALTER TABLE file_operations
    DROP CONSTRAINT file_operations_requested_by_fkey,
    ADD CONSTRAINT file_operations_requested_by_fkey
        FOREIGN KEY (requested_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE file_versions
    DROP CONSTRAINT file_versions_created_by_fkey,
    ADD CONSTRAINT file_versions_created_by_fkey
        FOREIGN KEY (created_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE metadata_provider_settings
    DROP CONSTRAINT metadata_provider_settings_updated_by_fkey,
    ADD CONSTRAINT metadata_provider_settings_updated_by_fkey
        FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE reader_fonts
    DROP CONSTRAINT reader_fonts_uploaded_by_fkey,
    ADD CONSTRAINT reader_fonts_uploaded_by_fkey
        FOREIGN KEY (uploaded_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE recycle_bin_entries
    DROP CONSTRAINT recycle_bin_entries_deleted_by_fkey,
    ADD CONSTRAINT recycle_bin_entries_deleted_by_fkey
        FOREIGN KEY (deleted_by) REFERENCES app_users(id) ON DELETE SET NULL;

ALTER TABLE role_permission_policy
    DROP CONSTRAINT role_permission_policy_updated_by_fkey,
    ADD CONSTRAINT role_permission_policy_updated_by_fkey
        FOREIGN KEY (updated_by) REFERENCES app_users(id) ON DELETE SET NULL;
