CREATE TABLE `article_opens` (
	`title` text PRIMARY KEY NOT NULL,
	`first_opened_at` text NOT NULL,
	`last_opened_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`mode` text NOT NULL,
	`prompt` text NOT NULL,
	`banned_words` text NOT NULL,
	`source_passage` text,
	`answer` text,
	`verdict` text,
	`passages` text,
	`used_banned_words` text,
	`passed` integer,
	`stage_before` text,
	`stage_after` text,
	`created_at` text NOT NULL,
	`answered_at` text
);
--> statement-breakpoint
CREATE TABLE `mastery` (
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`stage` text NOT NULL,
	`streak` integer NOT NULL,
	`interval_days` integer NOT NULL,
	`last_passed_at` text,
	`due_at` text NOT NULL,
	PRIMARY KEY(`target_kind`, `target_id`)
);
--> statement-breakpoint
-- Articles cached before opens were recorded were almost all opened in the reader.
INSERT OR IGNORE INTO `article_opens` (`title`, `first_opened_at`, `last_opened_at`)
SELECT replace(`title`, '_', ' '), `fetched_at`, `fetched_at` FROM `articles`;
