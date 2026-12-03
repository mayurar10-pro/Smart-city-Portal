import { and, count, desc, eq, ne } from 'drizzle-orm';
import { db } from './index.ts';
import {
  announcements,
  complaintHistory,
  complaints,
  notifications,
  services,
  users,
} from './schema.ts';

export interface UserRow {
  user_id: number;
  id: number;
  uid: string;
  email: string;
  name: string;
  mobile_number: string | null;
  role: string;
  photo_url: string | null;
  created_at: Date;
}

export interface ServiceView {
  service_id: number;
  service_name: string;
  category: string;
  description: string;
  address: string;
  latitude: number;
  longitude: number;
  contact: string;
  operating_hours: string;
  updated_at: Date;
  name: string;
  details: string;
  contact_number: string;
  emergency_contact: string;
  status: string;
}

export interface AnnouncementView {
  announcement_id: number;
  title: string;
  description: string;
  category: string;
  affected_area: string;
  created_at: Date;
  expires_at: Date | null;
  content: string;
  priority: string;
}

export interface LandmarkLink {
  title: string;
  uri: string;
}

export interface ComplaintView {
  complaint_id: number;
  tracking_id: string;
  user_id: number;
  category: string;
  title: string;
  description: string;
  image_path: string | null;
  latitude: number | null;
  longitude: number | null;
  location_accuracy: number | null;
  readable_address: string;
  landmark_context: string | null;
  landmark_links: LandmarkLink[];
  status: string;
  created_at: Date;
}

export interface ComplaintHistoryView {
  history_id: number;
  complaint_id: number;
  previous_status: string;
  new_status: string;
  updated_by: string;
  notes: string | null;
  updated_at: Date;
}

export interface NotificationView {
  notification_id: number;
  user_id: number;
  complaint_id: number | null;
  message: string;
  is_read: boolean;
  created_at: Date;
}

export const DEFAULT_MAP_LAT = 12.9716;
export const DEFAULT_MAP_LNG = 77.5946;

function mapUserRow(u: typeof users.$inferSelect): UserRow {
  return {
    id: u.id,
    user_id: u.id,
    uid: u.uid,
    email: u.email,
    name: u.name,
    mobile_number: u.mobileNumber,
    role: u.role,
    photo_url: u.photoUrl,
    created_at: u.createdAt,
  };
}

function mapServiceRow(s: typeof services.$inferSelect): ServiceView {
  return {
    service_id: s.serviceId,
    service_name: s.serviceName,
    category: s.category,
    description: s.description,
    address: s.address,
    latitude: s.latitude,
    longitude: s.longitude,
    contact: s.contact,
    operating_hours: s.operatingHours,
    updated_at: s.updatedAt,
    name: s.serviceName,
    details: s.description,
    contact_number: s.contact,
    emergency_contact: s.contact,
    status: s.category === 'Road Management' && s.operatingHours ? s.operatingHours : 'Operational',
  };
}

function mapAnnouncementRow(a: typeof announcements.$inferSelect): AnnouncementView {
  return {
    announcement_id: a.announcementId,
    title: a.title,
    description: a.description,
    category: a.category,
    affected_area: a.affectedArea,
    created_at: a.createdAt,
    expires_at: a.expiresAt,
    content: a.description,
    priority: 'Important',
  };
}

function parseLandmarkLinks(raw: string | null): LandmarkLink[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mapComplaintRow(c: typeof complaints.$inferSelect): ComplaintView {
  return {
    complaint_id: c.complaintId,
    tracking_id: c.trackingId,
    user_id: c.userId,
    category: c.category,
    title: c.title,
    description: c.description,
    image_path: c.imagePath,
    latitude: c.latitude,
    longitude: c.longitude,
    location_accuracy: c.locationAccuracy,
    readable_address: c.readableAddress,
    landmark_context: c.landmarkContext,
    landmark_links: parseLandmarkLinks(c.landmarkLinksJson),
    status: c.status,
    created_at: c.createdAt,
  };
}

function mapHistoryRow(h: typeof complaintHistory.$inferSelect): ComplaintHistoryView {
  return {
    history_id: h.historyId,
    complaint_id: h.complaintId,
    previous_status: h.previousStatus,
    new_status: h.newStatus,
    updated_by: h.updatedBy,
    notes: h.notes,
    updated_at: h.updatedAt,
  };
}

function mapNotificationRow(n: typeof notifications.$inferSelect): NotificationView {
  return {
    notification_id: n.notificationId,
    user_id: n.userId,
    complaint_id: n.complaintId,
    message: n.message,
    is_read: n.isRead,
    created_at: n.createdAt,
  };
}

export async function getUserByUid(uid: string): Promise<UserRow | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ? mapUserRow(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (getUserByUid):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserById(userId: number): Promise<UserRow | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    return rows[0] ? mapUserRow(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (getUserById):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getAuthorityCount(): Promise<number> {
  try {
    const [{ value }] = await db
      .select({ value: count() })
      .from(users)
      .where(eq(users.role, 'authority'));
    return value;
  } catch (error) {
    console.error('Database query failed (getAuthorityCount):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getSingleAuthorityUser(): Promise<UserRow | null> {
  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.role, 'authority'))
      .orderBy(users.id)
      .limit(1);
    return rows[0] ? mapUserRow(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (getSingleAuthorityUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getCitizenCount(): Promise<number> {
  try {
    const [{ value }] = await db
      .select({ value: count() })
      .from(users)
      .where(eq(users.role, 'citizen'));
    return value;
  } catch (error) {
    console.error('Database query failed (getCitizenCount):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export const SINGLE_ADMIN_UID = 'admin-municipal-007';

export async function getDesignatedAdminRecord(): Promise<{
  user: UserRow;
  passwordHash: string | null;
} | null> {
  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.uid, SINGLE_ADMIN_UID))
      .limit(1);
    if (!rows[0]) {
      return null;
    }
    return {
      user: mapUserRow(rows[0]),
      passwordHash: rows[0].passwordHash ?? null,
    };
  } catch (error) {
    console.error('Database query failed (getDesignatedAdminRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function bootstrapSingleAdminWithPassword(input: {
  email: string;
  name: string;
  passwordHash: string;
}): Promise<UserRow> {
  try {
    const normalizedEmail = input.email.trim().toLowerCase();

    // Enforce single-admin invariant: demote any other authority accounts to citizen
    await db
      .update(users)
      .set({ role: 'citizen' })
      .where(and(eq(users.role, 'authority'), ne(users.uid, SINGLE_ADMIN_UID)));

    const rows = await db
      .insert(users)
      .values({
        uid: SINGLE_ADMIN_UID,
        email: normalizedEmail,
        name: input.name,
        role: 'authority',
        passwordHash: input.passwordHash,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          name: input.name,
          role: 'authority',
          passwordHash: input.passwordHash,
        },
      })
      .returning();

    return mapUserRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (bootstrapSingleAdminWithPassword):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function ensureDesignatedAdminAccount(
  email: string,
  name = 'Municipal Administrator'
): Promise<UserRow> {
  try {
    const normalizedEmail = email.trim().toLowerCase();

    // Enforce single-admin invariant: demote any other authority accounts to citizen
    await db
      .update(users)
      .set({ role: 'citizen' })
      .where(and(eq(users.role, 'authority'), ne(users.uid, SINGLE_ADMIN_UID)));

    const existing = await db
      .select()
      .from(users)
      .where(eq(users.uid, SINGLE_ADMIN_UID))
      .limit(1);

    if (existing[0]) {
      if (existing[0].role !== 'authority' || existing[0].email.toLowerCase() !== normalizedEmail) {
        const updated = await db
          .update(users)
          .set({
            email: normalizedEmail,
            role: 'authority',
            name: existing[0].name || name,
          })
          .where(eq(users.uid, SINGLE_ADMIN_UID))
          .returning();
        return mapUserRow(updated[0]);
      }
      return mapUserRow(existing[0]);
    }

    const rows = await db
      .insert(users)
      .values({
        uid: SINGLE_ADMIN_UID,
        email: normalizedEmail,
        name,
        role: 'authority',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: normalizedEmail,
          role: 'authority',
        },
      })
      .returning();

    return mapUserRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (ensureDesignatedAdminAccount):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertUserFromFirebase(input: {
  uid: string;
  email: string;
  name: string;
  photoUrl?: string | null;
}): Promise<UserRow> {
  try {
    const existing = await db.select().from(users).where(eq(users.uid, input.uid)).limit(1);

    // Firebase Google Sign-In is exclusively for Citizen accounts (any Gmail allowed).
    // If a non-designated user previously had authority role, demote to citizen.
    const nextRole = 'citizen';

    const rows = await db
      .insert(users)
      .values({
        uid: input.uid,
        email: input.email,
        name: input.name,
        photoUrl: input.photoUrl ?? null,
        role: nextRole,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: input.email,
          name: existing[0]?.name || input.name,
          photoUrl: input.photoUrl ?? existing[0]?.photoUrl ?? null,
          role: nextRole,
        },
      })
      .returning();

    return mapUserRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (upsertUserFromFirebase):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateCitizenProfile(
  userId: number,
  data: { name: string; mobileNumber: string | null }
): Promise<UserRow | null> {
  try {
    const rows = await db
      .update(users)
      .set({
        name: data.name,
        mobileNumber: data.mobileNumber,
      })
      .where(eq(users.id, userId))
      .returning();
    return rows[0] ? mapUserRow(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (updateCitizenProfile):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listServices(): Promise<ServiceView[]> {
  try {
    const rows = await db.select().from(services).orderBy(services.serviceId);
    return rows.map(mapServiceRow);
  } catch (error) {
    console.error('Database query failed (listServices):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createServiceRecord(data: {
  service_name: string;
  category: string;
  description: string;
  address: string;
  latitude: number;
  longitude: number;
  contact: string;
  operating_hours: string;
}): Promise<ServiceView> {
  try {
    const rows = await db
      .insert(services)
      .values({
        serviceName: data.service_name,
        category: data.category,
        description: data.description,
        address: data.address,
        latitude: Number(data.latitude) || DEFAULT_MAP_LAT,
        longitude: Number(data.longitude) || DEFAULT_MAP_LNG,
        contact: data.contact,
        operatingHours: data.operating_hours,
      })
      .returning();
    return mapServiceRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (createServiceRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteServiceRecord(serviceId: number): Promise<boolean> {
  try {
    const deleted = await db
      .delete(services)
      .where(eq(services.serviceId, serviceId))
      .returning({ id: services.serviceId });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database query failed (deleteServiceRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listAnnouncements(): Promise<AnnouncementView[]> {
  try {
    const rows = await db.select().from(announcements).orderBy(desc(announcements.createdAt));
    return rows.map(mapAnnouncementRow);
  } catch (error) {
    console.error('Database query failed (listAnnouncements):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createAnnouncementRecord(data: {
  title: string;
  description: string;
  category: string;
  affected_area: string;
}): Promise<AnnouncementView> {
  try {
    const rows = await db
      .insert(announcements)
      .values({
        title: data.title,
        description: data.description,
        category: data.category,
        affectedArea: data.affected_area || 'Citywide',
      })
      .returning();
    return mapAnnouncementRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (createAnnouncementRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteAnnouncementRecord(announcementId: number): Promise<boolean> {
  try {
    const deleted = await db
      .delete(announcements)
      .where(eq(announcements.announcementId, announcementId))
      .returning({ id: announcements.announcementId });
    return deleted.length > 0;
  } catch (error) {
    console.error('Database query failed (deleteAnnouncementRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listComplaints(): Promise<ComplaintView[]> {
  try {
    const rows = await db.select().from(complaints).orderBy(desc(complaints.createdAt));
    return rows.map(mapComplaintRow);
  } catch (error) {
    console.error('Database query failed (listComplaints):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listComplaintsForUser(userId: number): Promise<ComplaintView[]> {
  try {
    const rows = await db
      .select()
      .from(complaints)
      .where(eq(complaints.userId, userId))
      .orderBy(desc(complaints.createdAt));
    return rows.map(mapComplaintRow);
  } catch (error) {
    console.error('Database query failed (listComplaintsForUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listComplaintsWithAuthors(): Promise<
  Array<ComplaintView & { author: { name: string; mobile_number: string; email: string | null } }>
> {
  try {
    const rows = await db
      .select({
        complaint: complaints,
        userName: users.name,
        userMobile: users.mobileNumber,
        userEmail: users.email,
      })
      .from(complaints)
      .leftJoin(users, eq(complaints.userId, users.id))
      .orderBy(desc(complaints.createdAt));

    return rows.map((row) => ({
      ...mapComplaintRow(row.complaint),
      author: {
        name: row.userName || 'Citizen',
        mobile_number: row.userMobile || row.userEmail || 'Verified Account',
        email: row.userEmail || null,
      },
    }));
  } catch (error) {
    console.error('Database query failed (listComplaintsWithAuthors):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findComplaintByTrackingId(trackingId: string): Promise<ComplaintView | null> {
  try {
    const rows = await db
      .select()
      .from(complaints)
      .where(eq(complaints.trackingId, trackingId))
      .limit(1);
    return rows[0] ? mapComplaintRow(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (findComplaintByTrackingId):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function findComplaintById(complaintId: number): Promise<ComplaintView | null> {
  try {
    const rows = await db
      .select()
      .from(complaints)
      .where(eq(complaints.complaintId, complaintId))
      .limit(1);
    return rows[0] ? mapComplaintRow(rows[0]) : null;
  } catch (error) {
    console.error('Database query failed (findComplaintById):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function createComplaintRecord(data: {
  tracking_id: string;
  user_id: number;
  category: string;
  title: string;
  description: string;
  image_path: string | null;
  latitude: number | null;
  longitude: number | null;
  location_accuracy: number | null;
  readable_address: string;
  landmark_context?: string | null;
  landmark_links?: LandmarkLink[];
  status?: string;
}): Promise<ComplaintView> {
  try {
    const rows = await db
      .insert(complaints)
      .values({
        trackingId: data.tracking_id,
        userId: data.user_id,
        category: data.category,
        title: data.title,
        description: data.description,
        imagePath: data.image_path,
        latitude: data.latitude,
        longitude: data.longitude,
        locationAccuracy: data.location_accuracy,
        readableAddress: data.readable_address,
        landmarkContext: data.landmark_context ?? null,
        landmarkLinksJson: data.landmark_links?.length
          ? JSON.stringify(data.landmark_links)
          : null,
        status: data.status || 'Submitted',
      })
      .returning();
    return mapComplaintRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (createComplaintRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateComplaintLandmarkContext(
  complaintId: number,
  landmarkContext: string,
  landmarkLinks: LandmarkLink[]
): Promise<void> {
  try {
    await db
      .update(complaints)
      .set({
        landmarkContext,
        landmarkLinksJson: landmarkLinks.length ? JSON.stringify(landmarkLinks) : null,
      })
      .where(eq(complaints.complaintId, complaintId));
  } catch (error) {
    console.error('Database query failed (updateComplaintLandmarkContext):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateComplaintStatus(
  complaintId: number,
  newStatus: string
): Promise<void> {
  try {
    await db
      .update(complaints)
      .set({ status: newStatus })
      .where(eq(complaints.complaintId, complaintId));
  } catch (error) {
    console.error('Database query failed (updateComplaintStatus):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function addComplaintHistoryRecord(data: {
  complaint_id: number;
  previous_status: string;
  new_status: string;
  updated_by: string;
  notes: string | null;
}): Promise<ComplaintHistoryView> {
  try {
    const rows = await db
      .insert(complaintHistory)
      .values({
        complaintId: data.complaint_id,
        previousStatus: data.previous_status,
        newStatus: data.new_status,
        updatedBy: data.updated_by,
        notes: data.notes,
      })
      .returning();
    return mapHistoryRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (addComplaintHistoryRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listComplaintHistory(complaintId: number): Promise<ComplaintHistoryView[]> {
  try {
    const rows = await db
      .select()
      .from(complaintHistory)
      .where(eq(complaintHistory.complaintId, complaintId))
      .orderBy(desc(complaintHistory.updatedAt));
    return rows.map(mapHistoryRow);
  } catch (error) {
    console.error('Database query failed (listComplaintHistory):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listAllComplaintHistoryMap(): Promise<Map<number, ComplaintHistoryView[]>> {
  try {
    const rows = await db
      .select()
      .from(complaintHistory)
      .orderBy(desc(complaintHistory.updatedAt));
    const map = new Map<number, ComplaintHistoryView[]>();
    for (const row of rows) {
      const mapped = mapHistoryRow(row);
      const list = map.get(mapped.complaint_id) || [];
      list.push(mapped);
      map.set(mapped.complaint_id, list);
    }
    return map;
  } catch (error) {
    console.error('Database query failed (listAllComplaintHistoryMap):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function addNotificationRecord(data: {
  user_id: number;
  complaint_id: number | null;
  message: string;
  is_read?: boolean;
}): Promise<NotificationView> {
  try {
    const rows = await db
      .insert(notifications)
      .values({
        userId: data.user_id,
        complaintId: data.complaint_id,
        message: data.message,
        isRead: data.is_read ?? false,
      })
      .returning();
    return mapNotificationRow(rows[0]);
  } catch (error) {
    console.error('Database query failed (addNotificationRecord):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listNotificationsForUser(userId: number): Promise<NotificationView[]> {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt));
    return rows.map(mapNotificationRow);
  } catch (error) {
    console.error('Database query failed (listNotificationsForUser):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUnreadNotificationCount(userId: number): Promise<number> {
  try {
    const [{ value }] = await db
      .select({ value: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), eq(notifications.isRead, false)));
    return value;
  } catch (error) {
    console.error('Database query failed (getUnreadNotificationCount):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function markNotificationAsRead(notificationId: number, userId: number): Promise<void> {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.notificationId, notificationId), eq(notifications.userId, userId)));
  } catch (error) {
    console.error('Database query failed (markNotificationAsRead):', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
