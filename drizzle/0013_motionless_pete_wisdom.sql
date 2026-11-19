ALTER TABLE `enrollments` ADD `purchase_id` integer NOT NULL REFERENCES purchases(id);--> statement-breakpoint
ALTER TABLE `enrollments` ADD `seat_id` integer REFERENCES coupons(id);--> statement-breakpoint
CREATE UNIQUE INDEX `enrollments_user_course_unique` ON `enrollments` (`user_id`,`course_id`);--> statement-breakpoint
CREATE INDEX `enrollments_purchase_idx` ON `enrollments` (`purchase_id`);