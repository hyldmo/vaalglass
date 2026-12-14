CREATE TABLE `deviceCode` (
	`id` text PRIMARY KEY,
	`deviceCode` text NOT NULL UNIQUE,
	`userCode` text NOT NULL UNIQUE,
	`userId` text,
	`expiresAt` date NOT NULL,
	`status` text NOT NULL,
	`lastPolledAt` date,
	`pollingInterval` integer,
	`clientId` text,
	`scope` text,
	CONSTRAINT `fk_deviceCode_userId_user_id_fk` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
