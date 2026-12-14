CREATE TABLE `build_drafts` (
	`user_id` text PRIMARY KEY,
	`draft` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_build_drafts_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
