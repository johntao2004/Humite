-- Multi-entry identifiers (类型 + 编号) and 5-star rating on books
ALTER TABLE books
    ADD COLUMN identifiers jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN rating smallint;

ALTER TABLE books
    ADD CONSTRAINT books_rating_check
    CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5));

-- Backfill existing single ISBN values into identifiers
UPDATE books
   SET identifiers = jsonb_build_array(jsonb_build_object('type', 'ISBN', 'value', btrim(isbn)))
 WHERE isbn IS NOT NULL AND btrim(isbn) <> '' AND identifiers = '[]'::jsonb;

-- Per-user independent read and archived flags
CREATE TABLE user_book_states (
    user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    book_id uuid NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    is_read boolean NOT NULL DEFAULT false,
    archived boolean NOT NULL DEFAULT false,
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, book_id)
);

CREATE INDEX user_book_states_book_idx ON user_book_states (book_id);
