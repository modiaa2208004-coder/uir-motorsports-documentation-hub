CREATE TABLE `email_access` (
	`user_id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`provider_user_id` text,
	`invited_by_user_id` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`joined_at` text,
	`revoked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_access_email_unique` ON `email_access` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `email_access_provider_user_id_unique` ON `email_access` (`provider_user_id`);--> statement-breakpoint
CREATE TABLE `email_challenges` (
	`email` text PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`issued_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`used_at` integer,
	`preview_digest` text
);
