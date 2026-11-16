CREATE TABLE `prerequisites` (
	`id` text PRIMARY KEY NOT NULL,
	`pair_key` text NOT NULL,
	`prerequisite_id` text NOT NULL,
	`dependent_id` text NOT NULL,
	`refs_b_to_a` integer NOT NULL,
	`refs_a_to_b` integer NOT NULL,
	`definition_quote` text,
	`verdict` text,
	`passages` text,
	`sources` text,
	`model` text,
	`status` text NOT NULL,
	`user_label` text,
	`created_at` text NOT NULL,
	`judged_at` text,
	FOREIGN KEY (`prerequisite_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`dependent_id`) REFERENCES `nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `prerequisites_pair_key` ON `prerequisites` (`pair_key`);