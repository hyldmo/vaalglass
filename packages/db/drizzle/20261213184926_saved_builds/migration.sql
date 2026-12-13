CREATE TABLE `saved_build_parts` (
	`build_id` text NOT NULL,
	`part` integer NOT NULL,
	`code` text NOT NULL,
	CONSTRAINT `saved_build_parts_pk` PRIMARY KEY(`build_id`, `part`),
	CONSTRAINT `fk_saved_build_parts_build_id_saved_builds_id_fk` FOREIGN KEY (`build_id`) REFERENCES `saved_builds`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `saved_builds` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_saved_builds_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `saved_builds_owner_date_idx` ON `saved_builds` (`user_id`,`updated_at`);