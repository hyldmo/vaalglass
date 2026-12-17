CREATE TABLE `item_checks` (
	`user_id` text PRIMARY KEY,
	`check` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_item_checks_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `price_cache` (
	`league` text NOT NULL,
	`hash` text NOT NULL,
	`result` text,
	`claim` text,
	`expires_at` integer NOT NULL,
	CONSTRAINT `price_cache_pk` PRIMARY KEY(`league`, `hash`)
);
--> statement-breakpoint
CREATE TABLE `price_calls` (
	`claim` text PRIMARY KEY,
	`at` integer NOT NULL,
	`until` integer NOT NULL
);
