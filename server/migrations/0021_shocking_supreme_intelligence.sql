ALTER TABLE `web_sources` ADD `pdf_hash` text;--> statement-breakpoint
ALTER TABLE `web_sources` ADD `pdf_meta` text;--> statement-breakpoint
CREATE INDEX `web_sources_pdf_hash` ON `web_sources` (`pdf_hash`);