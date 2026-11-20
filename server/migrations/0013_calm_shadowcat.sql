CREATE TABLE `components` (
	`id` text PRIMARY KEY NOT NULL,
	`node_id` text NOT NULL,
	`domain_id` text,
	`article_title` text NOT NULL,
	`article_revision` integer,
	`rank` integer NOT NULL,
	`tier` text NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`statement` text NOT NULL,
	`why` text NOT NULL,
	`passage` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON UPDATE no action ON DELETE set null
);
