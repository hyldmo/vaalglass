DROP INDEX IF EXISTS `catalog_revision_name`;--> statement-breakpoint
ALTER TABLE `catalog_index` DROP COLUMN `name`;--> statement-breakpoint
ALTER TABLE `catalog_index` DROP COLUMN `entry`;