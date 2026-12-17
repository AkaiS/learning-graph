CREATE TABLE `web_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`url_key` text NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`site_name` text,
	`byline` text,
	`html` text NOT NULL,
	`content_hash` text NOT NULL,
	`capture_method` text NOT NULL,
	`captured_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `web_sources_url_key` ON `web_sources` (`url_key`);--> statement-breakpoint
ALTER TABLE `nodes` ADD `auto_resolve_wikipedia` integer DEFAULT true NOT NULL;--> statement-breakpoint
CREATE TABLE `__note_links` AS SELECT `id` AS `note_id`, `node_id`, `created_at` AS `linked_at` FROM `notes`;--> statement-breakpoint
CREATE TABLE `__new_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`web_source_id` text,
	`text` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`web_source_id`) REFERENCES `web_sources`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_notes`("id", "web_source_id", "text", "created_at") SELECT "id", NULL, "text", "created_at" FROM `notes`;--> statement-breakpoint
DROP TABLE `notes`;--> statement-breakpoint
ALTER TABLE `__new_notes` RENAME TO `notes`;--> statement-breakpoint
CREATE INDEX `notes_web_source_id` ON `notes` (`web_source_id`);--> statement-breakpoint
CREATE TABLE `note_nodes` (
	`note_id` text NOT NULL,
	`node_id` text NOT NULL,
	`linked_at` text NOT NULL,
	PRIMARY KEY(`note_id`, `node_id`),
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `note_nodes_node_id` ON `note_nodes` (`node_id`);--> statement-breakpoint
INSERT INTO `note_nodes`("note_id", "node_id", "linked_at") SELECT "note_id", "node_id", "linked_at" FROM `__note_links`;--> statement-breakpoint
DROP TABLE `__note_links`;
