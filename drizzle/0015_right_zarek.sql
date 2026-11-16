CREATE TABLE `nudges_sent` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`course_id` integer NOT NULL,
	`kind` text NOT NULL,
	`lull_started_at` text NOT NULL,
	`sent_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `nudges_sent_user_course_kind_lull_idx` ON `nudges_sent` (`user_id`,`course_id`,`kind`,`lull_started_at`);--> statement-breakpoint
CREATE INDEX `nudges_sent_user_sent_idx` ON `nudges_sent` (`user_id`,`sent_at`);