CREATE TABLE `catalog_index` (
	`revision` text NOT NULL,
	`kind` text NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`entry` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_revision_kind_id` ON `catalog_index` (`revision`,`kind`,`id`);--> statement-breakpoint
CREATE INDEX `catalog_revision_name` ON `catalog_index` (`revision`,`name`);