CREATE TABLE `__new_mastery` (
	`target_kind` text NOT NULL,
	`target_id` text NOT NULL,
	`stage` text NOT NULL,
	`streak` integer NOT NULL,
	`last_passed_at` text,
	`due_at` text NOT NULL,
	`stability` real NOT NULL,
	`stability_fast` real NOT NULL,
	`difficulty` real NOT NULL,
	`reps` integer NOT NULL,
	`lapses` integer NOT NULL,
	`state` integer NOT NULL,
	`schedule_status` text NOT NULL,
	`learning_step` integer NOT NULL,
	`scheduled_days` real NOT NULL,
	`last_review_at` text,
	PRIMARY KEY(`target_kind`, `target_id`)
);
--> statement-breakpoint
INSERT INTO `__new_mastery`
SELECT `target_kind`, `target_id`, `stage`, `streak`, `last_passed_at`, `due_at`,
	0, 0, 0, 0, 0, 0, 'new', 0, 0, NULL
FROM `mastery`;
--> statement-breakpoint
DROP TABLE `mastery`;
--> statement-breakpoint
ALTER TABLE `__new_mastery` RENAME TO `mastery`;
