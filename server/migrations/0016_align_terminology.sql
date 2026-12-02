ALTER TABLE `explanations` RENAME TO `notes`;
--> statement-breakpoint
UPDATE `judgments` SET `target_kind` = 'note' WHERE `target_kind` = 'explanation';
--> statement-breakpoint
ALTER TABLE `components` RENAME TO `source_claims`;
--> statement-breakpoint
ALTER TABLE `source_claims` RENAME COLUMN `passage` TO `source_passage`;
--> statement-breakpoint
ALTER TABLE `nodes` RENAME COLUMN `understanding_claimed_at` TO `understood_at`;
--> statement-breakpoint
ALTER TABLE `nodes` RENAME COLUMN `last_gap_check` TO `last_understanding_check`;
--> statement-breakpoint
UPDATE `nodes` SET `last_understanding_check` = replace(`last_understanding_check`, '"componentId":', '"sourceClaimId":') WHERE `last_understanding_check` IS NOT NULL;
--> statement-breakpoint
UPDATE `nodes` SET `last_understanding_check` = replace(`last_understanding_check`, '"passage":', '"sourcePassage":') WHERE `last_understanding_check` IS NOT NULL;
--> statement-breakpoint
ALTER TABLE `judgments` RENAME COLUMN `passages` TO `source_passages`;
--> statement-breakpoint
ALTER TABLE `challenges` RENAME COLUMN `passages` TO `source_passages`;
--> statement-breakpoint
ALTER TABLE `prerequisites` RENAME COLUMN `passages` TO `source_passages`;
--> statement-breakpoint
ALTER TABLE `questions` RENAME COLUMN `answer_passages` TO `answer_source_passages`;
