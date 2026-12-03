import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  mobileNumber: text('mobile_number'),
  role: text('role').notNull().default('citizen'),
  passwordHash: text('password_hash'),
  photoUrl: text('photo_url'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const services = pgTable('services', {
  serviceId: serial('service_id').primaryKey(),
  serviceName: text('service_name').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  address: text('address').notNull(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  contact: text('contact').notNull().default(''),
  operatingHours: text('operating_hours').notNull().default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const complaints = pgTable('complaints', {
  complaintId: serial('complaint_id').primaryKey(),
  trackingId: text('tracking_id').notNull().unique(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  imagePath: text('image_path'),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  locationAccuracy: doublePrecision('location_accuracy'),
  readableAddress: text('readable_address').notNull(),
  landmarkContext: text('landmark_context'),
  landmarkLinksJson: text('landmark_links_json'),
  status: text('status').notNull().default('Submitted'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const complaintHistory = pgTable('complaint_history', {
  historyId: serial('history_id').primaryKey(),
  complaintId: integer('complaint_id')
    .references(() => complaints.complaintId, { onDelete: 'cascade' })
    .notNull(),
  previousStatus: text('previous_status').notNull(),
  newStatus: text('new_status').notNull(),
  updatedBy: text('updated_by').notNull(),
  notes: text('notes'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const announcements = pgTable('announcements', {
  announcementId: serial('announcement_id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  category: text('category').notNull(),
  affectedArea: text('affected_area').notNull().default('Citywide'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  expiresAt: timestamp('expires_at'),
});

export const notifications = pgTable('notifications', {
  notificationId: serial('notification_id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  complaintId: integer('complaint_id').references(() => complaints.complaintId, {
    onDelete: 'set null',
  }),
  message: text('message').notNull(),
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  complaints: many(complaints),
  notifications: many(notifications),
}));

export const complaintsRelations = relations(complaints, ({ one, many }) => ({
  author: one(users, {
    fields: [complaints.userId],
    references: [users.id],
  }),
  history: many(complaintHistory),
  notifications: many(notifications),
}));

export const complaintHistoryRelations = relations(complaintHistory, ({ one }) => ({
  complaint: one(complaints, {
    fields: [complaintHistory.complaintId],
    references: [complaints.complaintId],
  }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, {
    fields: [notifications.userId],
    references: [users.id],
  }),
  complaint: one(complaints, {
    fields: [notifications.complaintId],
    references: [complaints.complaintId],
  }),
}));
