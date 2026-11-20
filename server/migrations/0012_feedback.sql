CREATE TABLE `feedback` (
	`id` text PRIMARY KEY NOT NULL,
	`text` text NOT NULL,
	`node_id` text,
	`node_term` text,
	`edge_id` text,
	`edge_label` text,
	`reader_title` text,
	`domain_id` text,
	`domain_name` text,
	`graph_view` text,
	`bottom_tab` text,
	`created_at` text NOT NULL
);
