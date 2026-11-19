CREATE TABLE `domain_members` (
	`domain_id` text NOT NULL,
	`node_id` text NOT NULL,
	PRIMARY KEY(`domain_id`, `node_id`),
	FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `domains` (
	`id` text PRIMARY KEY NOT NULL,
	`center_node_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`center_node_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
