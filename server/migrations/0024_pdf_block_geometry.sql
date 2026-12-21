CREATE TABLE `pdf_block_geometry` (
	`web_source_id` text NOT NULL,
	`block_id` text NOT NULL,
	`lines_json` text NOT NULL,
	`regions_json` text NOT NULL,
	`inline_json` text NOT NULL,
	PRIMARY KEY(`web_source_id`, `block_id`),
	FOREIGN KEY (`web_source_id`) REFERENCES `web_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
