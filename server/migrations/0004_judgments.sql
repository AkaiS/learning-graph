CREATE TABLE `judgments` (
	`id` text PRIMARY KEY NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`claim` text NOT NULL,
	`verdict` text NOT NULL,
	`passages` text NOT NULL,
	`sources` text NOT NULL,
	`model` text NOT NULL,
	`created_at` text NOT NULL
);
