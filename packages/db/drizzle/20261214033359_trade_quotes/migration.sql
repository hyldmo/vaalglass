CREATE TABLE `trade_quotes` (
	`league` text NOT NULL,
	`name` text NOT NULL,
	`user_id` text NOT NULL,
	`value` real,
	`observed_at` integer NOT NULL,
	CONSTRAINT `trade_quotes_pk` PRIMARY KEY(`league`, `name`, `user_id`),
	CONSTRAINT `fk_trade_quotes_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
