CREATE TABLE `documents` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size` integer NOT NULL,
	`pages` integer NOT NULL,
	`extracted_text` text NOT NULL,
	`object_key` text NOT NULL,
	`created_at` integer NOT NULL
);
