CREATE TABLE `source_blocks` (
	`id` integer PRIMARY KEY NOT NULL,
	`doc_id` text NOT NULL,
	`section_id` integer NOT NULL,
	`ordinal` integer NOT NULL,
	`block_id` text NOT NULL,
	`type` text NOT NULL,
	`callout_kind` text,
	`callout_label` text,
	`label` text DEFAULT '' NOT NULL,
	`text` text NOT NULL,
	`search_text` text NOT NULL,
	`math_terms` text DEFAULT '' NOT NULL,
	`heading` text NOT NULL,
	`page_start` integer,
	`page_end` integer,
	`char_count` integer NOT NULL,
	FOREIGN KEY (`doc_id`) REFERENCES `source_docs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`section_id`) REFERENCES `source_sections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_blocks_doc_block` ON `source_blocks` (`doc_id`,`block_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `source_blocks_doc_ordinal` ON `source_blocks` (`doc_id`,`ordinal`);--> statement-breakpoint
CREATE INDEX `source_blocks_section` ON `source_blocks` (`section_id`,`ordinal`);--> statement-breakpoint
CREATE TABLE `source_docs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`ref_key` text NOT NULL,
	`web_source_id` text,
	`title` text NOT NULL,
	`content_version` text NOT NULL,
	`search_version` integer NOT NULL,
	`char_count` integer NOT NULL,
	`block_count` integer NOT NULL,
	`page_count` integer,
	`supersedes_id` text,
	`indexed_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`web_source_id`) REFERENCES `web_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_docs_ref_key` ON `source_docs` (`ref_key`);--> statement-breakpoint
CREATE INDEX `source_docs_web_source_id` ON `source_docs` (`web_source_id`);--> statement-breakpoint
CREATE TABLE `source_sections` (
	`id` integer PRIMARY KEY NOT NULL,
	`doc_id` text NOT NULL,
	`parent_id` integer,
	`section_key` text NOT NULL,
	`ordinal` integer NOT NULL,
	`depth` integer NOT NULL,
	`title` text NOT NULL,
	`path` text NOT NULL,
	`role` text DEFAULT 'body' NOT NULL,
	`page_start` integer,
	`page_end` integer,
	`first_block_ordinal` integer NOT NULL,
	`last_block_ordinal` integer NOT NULL,
	`char_count` integer NOT NULL,
	FOREIGN KEY (`doc_id`) REFERENCES `source_docs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `source_sections_doc_ordinal` ON `source_sections` (`doc_id`,`ordinal`);--> statement-breakpoint
CREATE TABLE `tutor_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`trigger_kind` text NOT NULL,
	`trigger_id` text NOT NULL,
	`kind` text NOT NULL,
	`term` text NOT NULL,
	`term_key` text NOT NULL,
	`node_id` text,
	`source_passages` text NOT NULL,
	`status` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text NOT NULL,
	`resolved_at` text,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tutor_suggestions_trigger_term` ON `tutor_suggestions` (`trigger_kind`,`trigger_id`,`term_key`);--> statement-breakpoint
CREATE INDEX `tutor_suggestions_term_key` ON `tutor_suggestions` (`term_key`);--> statement-breakpoint
ALTER TABLE `notes` ADD `source_section_id` integer REFERENCES source_sections(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE `notes` ADD `reading_block_id` text;--> statement-breakpoint
ALTER TABLE `notes` ADD `source_page` integer;--> statement-breakpoint
ALTER TABLE `questions` ADD `source_doc_id` text REFERENCES source_docs(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `questions` ADD `source_section_id` integer REFERENCES source_sections(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `source_claims` ADD `source_doc_id` text REFERENCES source_docs(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `source_claims` ADD `source_version` text;--> statement-breakpoint
ALTER TABLE `source_claims` ADD `scope_key` text;--> statement-breakpoint
CREATE INDEX `source_claims_node_source_doc` ON `source_claims` (`node_id`,`source_doc_id`);