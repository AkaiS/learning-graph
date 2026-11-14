CREATE TABLE `redirects` (
	`from_title` text PRIMARY KEY NOT NULL,
	`to_title` text NOT NULL,
	`resolved_at` text NOT NULL
);
