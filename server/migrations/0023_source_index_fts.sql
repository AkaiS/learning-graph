CREATE VIRTUAL TABLE `source_blocks_fts` USING fts5(
	heading,
	search_text,
	math_terms,
	content='source_blocks',
	content_rowid='id',
	tokenize="porter unicode61 remove_diacritics 2"
);
--> statement-breakpoint
CREATE TRIGGER `source_blocks_ai` AFTER INSERT ON `source_blocks` BEGIN
	INSERT INTO source_blocks_fts(rowid, heading, search_text, math_terms)
	VALUES (new.id, new.heading, new.search_text, new.math_terms);
END;
--> statement-breakpoint
CREATE TRIGGER `source_blocks_ad` AFTER DELETE ON `source_blocks` BEGIN
	INSERT INTO source_blocks_fts(source_blocks_fts, rowid, heading, search_text, math_terms)
	VALUES ('delete', old.id, old.heading, old.search_text, old.math_terms);
END;
--> statement-breakpoint
CREATE TRIGGER `source_blocks_au` AFTER UPDATE OF heading, search_text, math_terms ON `source_blocks` BEGIN
	INSERT INTO source_blocks_fts(source_blocks_fts, rowid, heading, search_text, math_terms)
	VALUES ('delete', old.id, old.heading, old.search_text, old.math_terms);
	INSERT INTO source_blocks_fts(rowid, heading, search_text, math_terms)
	VALUES (new.id, new.heading, new.search_text, new.math_terms);
END;
--> statement-breakpoint
CREATE VIRTUAL TABLE `source_blocks_vocab` USING fts5vocab(source_blocks_fts, 'row');
