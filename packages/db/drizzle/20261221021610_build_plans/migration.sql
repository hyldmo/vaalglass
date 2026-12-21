CREATE TABLE `build_plans` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`build_id` text,
	`name` text NOT NULL,
	`plan` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_build_plans_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_build_plans_build_id_saved_builds_id_fk` FOREIGN KEY (`build_id`) REFERENCES `saved_builds`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `build_plans_owner_date_idx` ON `build_plans` (`user_id`,`updated_at`);