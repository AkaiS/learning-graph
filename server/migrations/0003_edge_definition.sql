ALTER TABLE `edges` ADD `description` text;--> statement-breakpoint
ALTER TABLE `edges` ADD `origin` text DEFAULT 'user' NOT NULL;--> statement-breakpoint
ALTER TABLE `edges` ADD `evidence_article` text;--> statement-breakpoint
ALTER TABLE `edges` ADD `evidence_quote` text;--> statement-breakpoint
ALTER TABLE `edges` ADD `dismissed` integer DEFAULT false NOT NULL;