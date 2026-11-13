CREATE TABLE `questions` (
	`id` text PRIMARY KEY NOT NULL,
	`node_id` text NOT NULL,
	`text` text NOT NULL,
	`anchor_article_title` text,
	`anchor_section_title` text,
	`anchor_quote` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
