CREATE TABLE `node_sources` (
	`node_id` text NOT NULL,
	`source_id` text NOT NULL,
	`bound_at` text NOT NULL,
	PRIMARY KEY(`node_id`, `source_id`),
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `node_sources_source_id` ON `node_sources` (`source_id`);--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`wikipedia_title` text,
	`web_source_id` text,
	`title` text NOT NULL,
	`added_at` text NOT NULL,
	FOREIGN KEY (`web_source_id`) REFERENCES `web_sources`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "sources_kind_ref" CHECK(("sources"."kind" = 'wikipedia' AND "sources"."wikipedia_title" IS NOT NULL AND "sources"."wikipedia_title" <> '' AND "sources"."web_source_id" IS NULL) OR ("sources"."kind" IN ('web', 'pdf') AND "sources"."wikipedia_title" IS NULL AND "sources"."web_source_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sources_wikipedia_title` ON `sources` (`wikipedia_title`);--> statement-breakpoint
CREATE UNIQUE INDEX `sources_web_source_id` ON `sources` (`web_source_id`);--> statement-breakpoint
UPDATE `nodes` SET `article_title` = NULLIF(upper(substr(trim(replace(`article_title`, '_', ' ')), 1, 1)) || substr(trim(replace(`article_title`, '_', ' ')), 2), '') WHERE `article_title` IS NOT NULL;--> statement-breakpoint
INSERT INTO `sources`("id", "kind", "wikipedia_title", "web_source_id", "title", "added_at") SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), CASE WHEN `pdf_hash` IS NULL THEN 'web' ELSE 'pdf' END, NULL, `id`, `title`, `captured_at` FROM `web_sources`;--> statement-breakpoint
INSERT INTO `sources`("id", "kind", "wikipedia_title", "web_source_id", "title", "added_at") SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), 'wikipedia', `article_title`, NULL, `article_title`, min(`created_at`) FROM `nodes` WHERE `article_title` IS NOT NULL GROUP BY `article_title`;--> statement-breakpoint
INSERT INTO `node_sources`("node_id", "source_id", "bound_at") SELECT `nodes`.`id`, `sources`.`id`, `nodes`.`created_at` FROM `nodes` INNER JOIN `sources` ON `sources`.`wikipedia_title` = `nodes`.`article_title`;
