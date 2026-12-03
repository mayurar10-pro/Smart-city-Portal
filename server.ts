import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { Request, Response, NextFunction } from 'express';
import session from 'express-session';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { predictComplaintCategory } from './src/classifier.js';
import { publicFirebaseConfig } from './src/lib/firebase-admin.ts';
import {
  AuthRequest,
  getAllowedAdminEmail,
  requireApiAuth,
  resolveAuthenticatedDbUser,
  verifyBearerToken,
} from './src/middleware/auth.ts';
import {
  addComplaintHistoryRecord,
  addNotificationRecord,
  bootstrapSingleAdminWithPassword,
  ComplaintView,
  createAnnouncementRecord,
  createComplaintRecord,
  createServiceRecord,
  DEFAULT_MAP_LAT,
  DEFAULT_MAP_LNG,
  deleteAnnouncementRecord,
  deleteServiceRecord,
  ensureDesignatedAdminAccount,
  findComplaintById,
  findComplaintByTrackingId,
  getCitizenCount,
  getDesignatedAdminRecord,
  getUnreadNotificationCount,
  LandmarkLink,
  listAllComplaintHistoryMap,
  listAnnouncements,
  listComplaintHistory,
  listComplaints,
  listComplaintsForUser,
  listComplaintsWithAuthors,
  listNotificationsForUser,
  listServices,
  markNotificationAsRead,
  SINGLE_ADMIN_UID,
  updateCitizenProfile,
  updateComplaintLandmarkContext,
  updateComplaintStatus,
  upsertUserFromFirebase,
  UserRow,
} from './src/db/queries.ts';
import { ensureSeeded } from './src/db/seed.ts';
import {
  findCivicServicesWithGrounding,
  getIssueLandmarkContext,
} from './src/lib/gemini-maps.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const UPLOAD_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);
const MAX_CONTENT_LENGTH = Number(process.env.MAX_CONTENT_LENGTH || 16 * 1024 * 1024);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace('.', '');
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : 'jpg';
    const uniqueHex = crypto.randomBytes(6).toString('hex');
    cb(null, `up_${uniqueHex}.${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_CONTENT_LENGTH },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace('.', '');
    if (ALLOWED_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(null, false);
    }
  },
});

interface FlashMessage {
  category: string;
  message: string;
}

declare module 'express-session' {
  interface SessionData {
    firebaseUid?: string;
    portalMode?: 'citizen' | 'authority';
    flashes?: FlashMessage[];
  }
}

function addFlash(req: Request, category: string, message: string): void {
  if (!req.session.flashes) {
    req.session.flashes = [];
  }
  req.session.flashes.push({ category, message });
}

function formatDate(dt: Date | string | null | undefined, pattern = 'YYYY-MM-DD'): string {
  if (!dt) return '';
  const d = dt instanceof Date ? dt : new Date(dt);
  if (Number.isNaN(d.getTime())) return '';

  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  const mm = pad(d.getUTCMonth() + 1);
  const dd = pad(d.getUTCDate());
  const hh = pad(d.getUTCHours());
  const min = pad(d.getUTCMinutes());
  const ss = pad(d.getUTCSeconds());
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const mon = months[d.getUTCMonth()];

  if (pattern === 'YYYY-MM-DD HH:mm:ss UTC') {
    return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} UTC`;
  }
  if (pattern === 'YYYY-MM-DD HH:mm') {
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  }
  if (pattern === 'DD MMM, HH:mm') {
    return `${dd} ${mon}, ${hh}:${min}`;
  }
  if (pattern === 'DD MMM YYYY, HH:mm') {
    return `${dd} ${mon} ${yyyy}, ${hh}:${min}`;
  }
  return `${yyyy}-${mm}-${dd}`;
}

function getMapsApiKey(): string {
  return (process.env.VITE_GOOGLE_MAPS_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '').trim();
}

function verifySameOrigin(req: Request): boolean {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!rawHost) return false;

  const origin = req.headers.origin;
  if (origin) {
    try {
      return new URL(origin).host.toLowerCase() === rawHost;
    } catch {
      return false;
    }
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      return new URL(referer).host.toLowerCase() === rawHost;
    } catch {
      return false;
    }
  }

  return true;
}

function verifyEnvAdminPassword(candidate: string, configured: string): boolean {
  const candidateDigest = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const configuredDigest = crypto.createHash('sha256').update(configured, 'utf8').digest();
  return crypto.timingSafeEqual(candidateDigest, configuredDigest);
}

function isDesignatedAdminUser(user: UserRow | null | undefined): boolean {
  if (!user) return false;
  return (
    user.uid === SINGLE_ADMIN_UID &&
    user.role === 'authority' &&
    user.email.trim().toLowerCase() === getAllowedAdminEmail()
  );
}

async function requireCitizen(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveAuthenticatedDbUser(req);
    if (!user) {
      addFlash(req, 'warning', 'Please sign in with Google to access your citizen dashboard or submit a civic issue.');
      res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
      return;
    }
    req.dbUser = user;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    addFlash(req, 'danger', 'Unable to verify your session. Please sign in again.');
    res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  }
}

async function requireAuthority(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) && !verifySameOrigin(req)) {
      res.status(403).send('Forbidden: Invalid request origin.');
      return;
    }
    const user = await resolveAuthenticatedDbUser(req);
    if (!isDesignatedAdminUser(user) || req.session.portalMode !== 'authority') {
      res.status(403).send('Forbidden: Authorized Municipal Admin access required.');
      return;
    }
    req.dbUser = user!;
    next();
  } catch (error) {
    console.error('Authority verification error:', error);
    res.status(403).send('Forbidden: Authorized Municipal Admin access required.');
  }
}

const SESSION_SECRET = process.env.SECRET_KEY || crypto.randomBytes(32).toString('hex');

const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.urlencoded({ extended: true, limit: '20mb' }));
app.use(express.json({ limit: '20mb' }));

app.use(
  session({
    secret: SESSION_SECRET,
    proxy: true,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: 'auto',
      sameSite: 'auto' as unknown as boolean,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  })
);

function applyCrossSiteCookieOptions(req: Request): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (req.session && isHttps) {
    const cookieOpts = req.session.cookie as session.Cookie & { partitioned?: boolean };
    cookieOpts.secure = true;
    cookieOpts.sameSite = 'none';
    cookieOpts.partitioned = true;
  }
}

// Enable Partitioned (CHIPS) on HTTPS so session cookies persist in cross-origin preview iframes
app.use((req: Request, _res: Response, next: NextFunction) => {
  applyCrossSiteCookieOptions(req);
  next();
});

app.use('/static', express.static(path.join(__dirname, 'static')));
app.use('/assets', express.static(path.join(__dirname, 'src', 'assets')));
app.use('/uploads', express.static(UPLOAD_DIR));

// Lazy Idempotent Seeding + Global Template Locals Middleware
app.use(async (req: AuthRequest, res: Response, next: NextFunction) => {
  await ensureSeeded();

  let dbUser: UserRow | null = null;
  let unreadCount = 0;

  try {
    dbUser = await resolveAuthenticatedDbUser(req);
    if (dbUser) {
      req.dbUser = dbUser;
      unreadCount = await getUnreadNotificationCount(dbUser.user_id);
    }
  } catch (error) {
    console.error('Session lookup error:', error);
  }

  const flashes = req.session.flashes && req.session.flashes.length > 0 ? [...req.session.flashes] : [];
  if (req.session.flashes && req.session.flashes.length > 0) {
    req.session.flashes = [];
  }

  const isAdminSession =
    isDesignatedAdminUser(dbUser) && req.session.portalMode === 'authority';
  const effectiveUserType = dbUser ? (isAdminSession ? 'authority' : 'citizen') : null;

  res.locals.current_year = new Date().getFullYear();
  res.locals.unread_notif_count = unreadCount;
  res.locals.user_type = effectiveUserType;
  res.locals.is_authority = isAdminSession;
  res.locals.is_authority_route =
    req.path.startsWith('/authority') || req.path.startsWith('/admin');
  res.locals.current_user = dbUser;
  res.locals.is_authenticated = Boolean(dbUser);
  res.locals.flashes = flashes;
  res.locals.current_path = req.path;
  res.locals.formatDate = formatDate;
  res.locals.mapsApiKey = getMapsApiKey();
  res.locals.firebaseConfig = publicFirebaseConfig;
  next();
});

// =====================================================================
// AUTHENTICATION SESSION EXCHANGE (FIREBASE GOOGLE SIGN-IN)
// =====================================================================

app.get('/api/auth/session', (req: AuthRequest, res: Response) => {
  res.json({
    authenticated: Boolean(req.dbUser),
    role: req.dbUser?.role || null,
  });
});

app.post('/api/auth/session', async (req: Request, res: Response) => {
  try {
    const portal = req.body?.portal === 'authority' ? 'authority' : 'citizen';
    if (portal === 'authority') {
      res.status(403).json({
        error:
          'Municipal Admin login requires the authorized admin email and password on the Admin Login page.',
      });
      return;
    }

    const decoded = await verifyBearerToken(req);
    if (!decoded) {
      res.status(401).json({ error: 'Invalid or missing Firebase ID token.' });
      return;
    }

    const email = decoded.email || `${decoded.uid}@users.smartcity.local`;
    const name = decoded.name || email.split('@')[0] || 'Citizen';

    // Citizen Sign In is open to any Gmail/Google account with zero restrictions
    const user = await upsertUserFromFirebase({
      uid: decoded.uid,
      email,
      name,
      photoUrl: decoded.picture || null,
    });

    applyCrossSiteCookieOptions(req);

    req.session.firebaseUid = user.uid;
    req.session.portalMode = 'citizen';

    addFlash(req, 'success', `Welcome, ${user.name}! Signed in securely with Google.`);

    await new Promise<void>((resolve, reject) => {
      req.session.save((err) => (err ? reject(err) : resolve()));
    });

    const requestedNext = typeof req.body?.next === 'string' ? req.body.next.trim() : '';
    const safeRedirect =
      requestedNext.startsWith('/') && !requestedNext.startsWith('//')
        ? requestedNext
        : '/citizen/dashboard';

    res.json({
      ok: true,
      role: user.role,
      redirectUrl: safeRedirect,
    });
  } catch (error) {
    console.error('Session creation error:', error);
    res.status(500).json({ error: 'Unable to complete sign-in. Please try again.' });
  }
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  req.session.firebaseUid = undefined;
  req.session.portalMode = undefined;
  res.json({ ok: true });
});

// =====================================================================
// PUBLIC & CITIZEN PORTAL ROUTES
// =====================================================================

app.get('/', async (_req: Request, res: Response) => {
  try {
    const [allAnnouncements, allComplaints, allServices] = await Promise.all([
      listAnnouncements(),
      listComplaints(),
      listServices(),
    ]);

    const announcements = allAnnouncements.slice(0, 4);
    const total = allComplaints.length;
    const resolved = allComplaints.filter((c) => c.status === 'Resolved').length;
    const pending = allComplaints.filter((c) => c.status !== 'Resolved' && c.status !== 'Rejected').length;
    const facilities_count = allServices.length;

    res.render('index', {
      announcements,
      analytics: { total, resolved, pending, facilities_count },
    });
  } catch (error) {
    console.error('Error loading homepage:', error);
    res.render('index', {
      announcements: [],
      analytics: { total: 0, resolved: 0, pending: 0, facilities_count: 0 },
    });
  }
});

app.get('/services', async (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim();
  try {
    const allServices = await listServices();
    let matchingFacilities = allServices;
    if (q) {
      const lower = q.toLowerCase();
      matchingFacilities = allServices.filter(
        (s) =>
          s.service_name.toLowerCase().includes(lower) ||
          s.address.toLowerCase().includes(lower) ||
          s.description.toLowerCase().includes(lower) ||
          s.category.toLowerCase().includes(lower)
      );
    }
    res.render('services', { q, matchingFacilities: q ? matchingFacilities : [] });
  } catch (error) {
    console.error('Error loading services:', error);
    res.render('services', { q, matchingFacilities: [] });
  }
});

app.get('/waste', async (req: Request, res: Response) => {
  const search = String(req.query.search || '').trim();
  try {
    const [allServices, allAnnouncements] = await Promise.all([listServices(), listAnnouncements()]);
    let facilities = allServices.filter((s) => s.category === 'Waste Management');
    if (search) {
      const lower = search.toLowerCase();
      facilities = facilities.filter(
        (s) =>
          s.service_name.toLowerCase().includes(lower) ||
          s.address.toLowerCase().includes(lower) ||
          s.description.toLowerCase().includes(lower)
      );
    }
    const announcements = allAnnouncements.filter(
      (a) => a.category === 'Waste Management' || a.category === 'General'
    );
    res.render('waste', { facilities, announcements, search });
  } catch (error) {
    console.error('Error loading waste portal:', error);
    res.render('waste', { facilities: [], announcements: [], search });
  }
});

app.get('/hospitals', async (req: Request, res: Response) => {
  const search = String(req.query.search || '').trim();
  const department = String(req.query.department || '').trim();
  try {
    const [allServices, allAnnouncements] = await Promise.all([listServices(), listAnnouncements()]);
    let facilities = allServices.filter((s) => s.category === 'Hospital Services');

    if (search) {
      const lower = search.toLowerCase();
      facilities = facilities.filter(
        (s) =>
          s.service_name.toLowerCase().includes(lower) ||
          s.address.toLowerCase().includes(lower) ||
          s.description.toLowerCase().includes(lower)
      );
    }
    if (department) {
      const deptLower = department.toLowerCase();
      facilities = facilities.filter((s) => s.description.toLowerCase().includes(deptLower));
    }

    const announcements = allAnnouncements.filter(
      (a) => a.category === 'Hospital Services' || a.category === 'General'
    );
    res.render('hospitals', { facilities, announcements, search, department });
  } catch (error) {
    console.error('Error loading hospitals:', error);
    res.render('hospitals', { facilities: [], announcements: [], search, department });
  }
});

app.get('/roads', async (req: Request, res: Response) => {
  const search = String(req.query.search || '').trim();
  try {
    const [allServices, allAnnouncements] = await Promise.all([listServices(), listAnnouncements()]);
    let facilities = allServices.filter((s) => s.category === 'Road Management');
    if (search) {
      const lower = search.toLowerCase();
      facilities = facilities.filter(
        (s) =>
          s.service_name.toLowerCase().includes(lower) ||
          s.address.toLowerCase().includes(lower) ||
          s.description.toLowerCase().includes(lower)
      );
    }
    const announcements = allAnnouncements.filter(
      (a) => a.category === 'Road Management' || a.category === 'General'
    );
    res.render('roads', { facilities, announcements, search });
  } catch (error) {
    console.error('Error loading roads:', error);
    res.render('roads', { facilities: [], announcements: [], search });
  }
});

app.get('/map', (req: Request, res: Response) => {
  const category = String(req.query.category || 'all');
  const focusLat = req.query.lat ? Number(req.query.lat) : null;
  const focusLng = req.query.lng ? Number(req.query.lng) : null;
  res.render('map', { active_category: category, focusLat, focusLng });
});

app.get('/announcements', async (req: Request, res: Response) => {
  const category = String(req.query.category || 'All');
  try {
    let list = await listAnnouncements();
    if (category !== 'All') {
      list = list.filter((a) => a.category === category || a.category === 'General');
    }
    res.render('announcements', { announcements: list, active_category: category });
  } catch (error) {
    console.error('Error loading announcements:', error);
    res.render('announcements', { announcements: [], active_category: category });
  }
});

// =====================================================================
// CITIZEN AUTH PAGES
// =====================================================================

app.get('/register', (req: AuthRequest, res: Response) => {
  if (req.dbUser) {
    res.redirect('/citizen/dashboard');
    return;
  }
  res.render('register', { nextUrl: String(req.query.next || '') });
});

app.get('/login', (req: AuthRequest, res: Response) => {
  if (req.dbUser && req.session.portalMode !== 'authority') {
    res.redirect('/citizen/dashboard');
    return;
  }
  const nextUrl = String(req.query.next || '');
  res.render('login', { nextUrl });
});

app.get('/logout', (req: Request, res: Response) => {
  req.session.firebaseUid = undefined;
  req.session.portalMode = undefined;
  addFlash(req, 'info', 'You have been signed out safely.');
  res.redirect('/');
});

// =====================================================================
// CITIZEN DASHBOARD & PROFILE
// =====================================================================

app.get('/citizen/dashboard', requireCitizen, async (req: AuthRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const citizen = req.dbUser!;
    req.session.portalMode = 'citizen';

    const [userComplaints, notifications, historyMap, announcementsList] = await Promise.all([
      listComplaintsForUser(citizen.user_id),
      listNotificationsForUser(citizen.user_id),
      listAllComplaintHistoryMap(),
      listAnnouncements(),
    ]);

    const enrichedComplaints = userComplaints.map((cmp) => {
      const historyList = historyMap.get(cmp.complaint_id) || [];
      const latestAdminResponse =
        historyList.find((h) => h.previous_status !== 'None') || null;
      return {
        ...cmp,
        historyList,
        latest_response: latestAdminResponse,
      };
    });

    const stats = {
      total: enrichedComplaints.length,
      submitted: enrichedComplaints.filter((c) => c.status === 'Submitted').length,
      under_review: enrichedComplaints.filter((c) => c.status === 'Under Review').length,
      assigned: enrichedComplaints.filter((c) => c.status === 'Assigned').length,
      in_progress: enrichedComplaints.filter((c) => c.status === 'In Progress').length,
      resolved: enrichedComplaints.filter((c) => c.status === 'Resolved').length,
      rejected: enrichedComplaints.filter((c) => c.status === 'Rejected').length,
    };

    const unread_count = notifications.filter((n) => !n.is_read).length;

    res.render('citizen_dashboard', {
      complaints: enrichedComplaints,
      notifications,
      announcements: announcementsList.slice(0, 5),
      stats,
      unread_count,
    });
  } catch (error) {
    console.error('Citizen dashboard load error:', error);
    addFlash(req, 'warning', 'Could not load all dashboard items. Please refresh.');
    res.render('citizen_dashboard', {
      complaints: [],
      notifications: [],
      announcements: [],
      stats: { total: 0, submitted: 0, under_review: 0, assigned: 0, in_progress: 0, resolved: 0, rejected: 0 },
      unread_count: 0,
    });
  }
});

app.post('/citizen/profile/update', requireCitizen, async (req: AuthRequest, res: Response) => {
  try {
    const citizen = req.dbUser!;
    const name = String(req.body.name || '').trim();
    const rawMobile = String(req.body.mobile_number || '').trim();
    const mobileNumber = rawMobile ? rawMobile.replace(/\s+/g, '') : null;

    if (mobileNumber && !/^[0-9]{10}$/.test(mobileNumber)) {
      addFlash(req, 'danger', 'Please enter a valid 10-digit mobile number or leave it blank.');
      res.redirect('/citizen/dashboard');
      return;
    }

    if (name) {
      await updateCitizenProfile(citizen.user_id, { name, mobileNumber });
      addFlash(req, 'success', 'Your profile details have been updated.');
    }
  } catch (error) {
    console.error('Profile update failed:', error);
    addFlash(req, 'danger', 'Unable to update profile right now.');
  }
  res.redirect('/citizen/dashboard');
});

app.post('/citizen/notification/:notification_id/read', requireCitizen, async (req: AuthRequest, res: Response) => {
  try {
    const notifId = Number(req.params.notification_id);
    if (Number.isFinite(notifId)) {
      await markNotificationAsRead(notifId, req.dbUser!.user_id);
    }
  } catch (error) {
    console.error('Mark notification read failed:', error);
  }
  res.redirect('/citizen/dashboard');
});

// =====================================================================
// CIVIC ISSUE REPORTING & TRACKING
// =====================================================================

app.get('/report', requireCitizen, (req: AuthRequest, res: Response) => {
  if (isDesignatedAdminUser(req.dbUser) && req.session.portalMode === 'authority') {
    addFlash(
      req,
      'warning',
      'Issue reporting is restricted to the Citizen Portal. Use the Municipal Admin Console to process complaints and publish announcements.'
    );
    res.redirect('/authority/dashboard');
    return;
  }
  const prefill_category = String(req.query.category || 'Waste Management');
  const prefill_location = String(req.query.location || '');
  res.render('report_issue', { prefill_category, prefill_location });
});

app.post('/report', requireCitizen, upload.single('image'), async (req: AuthRequest, res: Response) => {
  if (isDesignatedAdminUser(req.dbUser) && req.session.portalMode === 'authority') {
    res.status(403).send('Forbidden: Issue reporting is only available on the Citizen Portal.');
    return;
  }
  const citizen = req.dbUser!;
  const title = String(req.body.title || '').trim();
  const category = String(req.body.category || '').trim();
  const description = String(req.body.description || '').trim();
  const readable_address = String(req.body.readable_address || '').trim();

  const rawLat = req.body.latitude ? parseFloat(String(req.body.latitude)) : NaN;
  const rawLng = req.body.longitude ? parseFloat(String(req.body.longitude)) : NaN;
  const rawAcc = req.body.location_accuracy ? parseFloat(String(req.body.location_accuracy)) : NaN;

  const latitude = Number.isFinite(rawLat) ? rawLat : null;
  const longitude = Number.isFinite(rawLng) ? rawLng : null;
  const location_accuracy = Number.isFinite(rawAcc) ? rawAcc : null;

  if (!title || !category || !description || !readable_address) {
    addFlash(req, 'danger', 'Please complete all required fields (Category, Title, Description, and Address).');
    res.render('report_issue', {
      prefill_category: category || 'Waste Management',
      prefill_location: readable_address,
      flashes: req.session.flashes,
    });
    req.session.flashes = [];
    return;
  }

  let savedImageFilename: string | null = null;
  const cameraData = String(req.body.camera_captured_data || '').trim();

  if (cameraData && cameraData.startsWith('data:image')) {
    try {
      const commaIdx = cameraData.indexOf(',');
      if (commaIdx !== -1) {
        const encoded = cameraData.slice(commaIdx + 1);
        const imageBytes = Buffer.from(encoded, 'base64');
        savedImageFilename = `cam_${crypto.randomBytes(6).toString('hex')}.jpg`;
        fs.writeFileSync(path.join(UPLOAD_DIR, savedImageFilename), imageBytes);
      }
    } catch (err) {
      console.error('Error saving camera snapshot:', err);
    }
  } else if (req.file) {
    savedImageFilename = req.file.filename;
  }

  let landmarkContext = String(req.body.landmark_context || '').trim() || null;
  let landmarkLinks: LandmarkLink[] = [];
  const rawLinks = String(req.body.landmark_links_json || '').trim();
  if (rawLinks) {
    try {
      const parsed = JSON.parse(rawLinks);
      if (Array.isArray(parsed)) {
        landmarkLinks = parsed.filter(
          (item) => item && typeof item.uri === 'string' && typeof item.title === 'string'
        );
      }
    } catch {
      landmarkLinks = [];
    }
  }

  if (!landmarkContext && latitude !== null && longitude !== null && process.env.GEMINI_API_KEY) {
    try {
      const grounded = await Promise.race([
        getIssueLandmarkContext({
          lat: latitude,
          lng: longitude,
          address: readable_address,
          category,
          title,
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
      if (grounded && grounded.text) {
        landmarkContext = grounded.text;
        landmarkLinks = grounded.places.map((p) => ({ title: p.title, uri: p.uri }));
      }
    } catch (err) {
      console.error('Automatic landmark context enrichment skipped:', err);
    }
  }

  const catCodes: Record<string, string> = {
    'Waste Management': 'WST',
    'Hospital Services': 'HSP',
    'Road Management': 'ROD',
  };
  const code = catCodes[category] || 'CIV';
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const randSuffix = String(Math.floor(1000 + Math.random() * 9000));
  const tracking_id = `SCC-${code}-${dateStr}-${randSuffix}`;

  try {
    const complaint = await createComplaintRecord({
      tracking_id,
      user_id: citizen.user_id,
      category,
      title,
      description,
      image_path: savedImageFilename,
      latitude,
      longitude,
      location_accuracy,
      readable_address,
      landmark_context: landmarkContext,
      landmark_links: landmarkLinks,
      status: 'Submitted',
    });

    await addComplaintHistoryRecord({
      complaint_id: complaint.complaint_id,
      previous_status: 'None',
      new_status: 'Submitted',
      updated_by: `Citizen (${citizen.name})`,
      notes: 'Grievance submitted with supporting photographic and GPS evidence.',
    });

    await addNotificationRecord({
      user_id: citizen.user_id,
      complaint_id: complaint.complaint_id,
      message: `Grievance '${title}' submitted successfully. Your Tracking ID is ${tracking_id}.`,
      is_read: false,
    });

    addFlash(req, 'success', `Your complaint has been successfully registered! Unique Tracking ID: ${tracking_id}`);
    res.redirect(`/track/${encodeURIComponent(tracking_id)}`);
  } catch (error) {
    console.error('Complaint submission failed:', error);
    addFlash(req, 'danger', 'Unable to submit your complaint right now. Please try again.');
    res.render('report_issue', {
      prefill_category: category || 'Waste Management',
      prefill_location: readable_address,
      flashes: req.session.flashes,
    });
    req.session.flashes = [];
  }
});

app.get(['/track', '/track/:tracking_id'], async (req: AuthRequest, res: Response) => {
  const searched_id = String(req.params.tracking_id || req.query.tracking_id || '').trim();
  const user = req.dbUser || null;
  let complaint: ComplaintView | null = null;
  let history: Awaited<ReturnType<typeof listComplaintHistory>> = [];

  if (searched_id) {
    try {
      const found = await findComplaintByTrackingId(searched_id);
      if (found) {
        if (user && (user.role === 'authority' || found.user_id === user.user_id)) {
          complaint = found;
          history = await listComplaintHistory(found.complaint_id);
        } else if (user) {
          addFlash(req, 'danger', "Privacy Protection: You are not authorized to view another citizen's complaint.");
          res.redirect('/citizen/dashboard');
          return;
        } else {
          addFlash(req, 'info', 'Please sign in with Google to view your private complaint details.');
          res.redirect(`/login?next=${encodeURIComponent(`/track/${searched_id}`)}`);
          return;
        }
      } else {
        addFlash(req, 'warning', `No complaint found with Tracking ID: ${searched_id}. Please verify your ID.`);
      }
    } catch (error) {
      console.error('Complaint lookup error:', error);
      addFlash(req, 'danger', 'Unable to retrieve complaint details right now.');
    }
  }

  res.render('track_issue', { complaint, history, searched_id });
});

// =====================================================================
// API ENDPOINTS (ML CATEGORIZATION, MAP DATA, GEOCODING PROXY, GEMINI)
// =====================================================================

app.post('/api/predict-category', (req: Request, res: Response) => {
  const text = String((req.body && req.body.text) || '').trim();
  if (!text) {
    res.json({ category: 'Waste Management', confidence: 0.0, scores: {} });
    return;
  }
  const result = predictComplaintCategory(text);
  res.json(result);
});

app.get('/api/facilities', async (req: Request, res: Response) => {
  try {
    const category = String(req.query.category || 'all');
    const allServices = await listServices();
    const servicesList =
      category !== 'all' ? allServices.filter((s) => s.category === category) : allServices;

    const data = servicesList.map((s) => ({
      service_id: s.service_id,
      service_name: s.service_name,
      name: s.service_name,
      category: s.category,
      description: s.description,
      details: s.description,
      address: s.address,
      latitude: s.latitude,
      longitude: s.longitude,
      contact: s.contact,
      contact_number: s.contact,
      operating_hours: s.operating_hours,
    }));

    res.json(data);
  } catch (error) {
    console.error('Error fetching facilities:', error);
    res.status(500).json({ error: 'Unable to load city facilities.' });
  }
});

app.get('/api/complaints-map', async (_req: Request, res: Response) => {
  try {
    const allComplaints = await listComplaints();
    const filtered = allComplaints.filter((c) => c.latitude !== null && c.longitude !== null);

    const data = filtered.map((c) => ({
      complaint_id: c.complaint_id,
      tracking_id: c.tracking_id,
      category: c.category,
      title: c.title,
      description: c.description.length > 80 ? `${c.description.slice(0, 80)}...` : c.description,
      latitude: Number(c.latitude!.toFixed(3)),
      longitude: Number(c.longitude!.toFixed(3)),
      readable_address: c.readable_address.split(',')[0],
      location_name: c.readable_address.split(',')[0],
      status: c.status,
    }));

    res.json(data);
  } catch (error) {
    console.error('Error fetching complaints map:', error);
    res.status(500).json({ error: 'Unable to load reported complaints.' });
  }
});

// Server-side Google Maps Geocoding REST Proxy (avoids browser CORS & protects key)
app.get('/api/reverse-geocode', async (req: Request, res: Response) => {
  const lat = parseFloat(String(req.query.lat || ''));
  const lng = parseFloat(String(req.query.lng || ''));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
    return;
  }

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    res.json({
      formattedAddress: `Location near (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      fallback: true,
    });
    return;
  }

  try {
    const v4Url = new URL('https://geocode.googleapis.com/v4/geocode/location');
    v4Url.searchParams.append('location.latitude', String(lat));
    v4Url.searchParams.append('location.longitude', String(lng));
    v4Url.searchParams.append('languageCode', 'en');

    const v4Resp = await fetch(v4Url.toString(), {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'results.placeId,results.formattedAddress',
        'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
      },
    });

    if (v4Resp.status === 429) {
      res.status(429).json({ error: 'RESOURCE_EXHAUSTED', quotaExceeded: true });
      return;
    }

    if (v4Resp.ok) {
      const v4Data = (await v4Resp.json()) as {
        results?: Array<{ formattedAddress?: string; placeId?: string }>;
        error?: { status?: string };
      };
      if (v4Data?.error?.status === 'RESOURCE_EXHAUSTED') {
        res.status(429).json({ error: 'RESOURCE_EXHAUSTED', quotaExceeded: true });
        return;
      }
      const best = v4Data?.results?.[0];
      if (best?.formattedAddress) {
        res.json({
          formattedAddress: best.formattedAddress,
          placeId: best.placeId || null,
        });
        return;
      }
    }

    // Fallback to standard Geocoding REST JSON endpoint if v4 returns 403/404
    const v1Url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    v1Url.searchParams.append('latlng', `${lat},${lng}`);
    v1Url.searchParams.append('language', 'en');
    v1Url.searchParams.append('key', apiKey);

    const v1Resp = await fetch(v1Url.toString());
    if (v1Resp.status === 429) {
      res.status(429).json({ error: 'RESOURCE_EXHAUSTED', quotaExceeded: true });
      return;
    }
    const v1Data = (await v1Resp.json()) as {
      status?: string;
      results?: Array<{ formatted_address?: string; place_id?: string }>;
    };
    if (v1Data.status === 'OVER_QUERY_LIMIT') {
      res.status(429).json({ error: 'RESOURCE_EXHAUSTED', quotaExceeded: true });
      return;
    }
    const topResult = v1Data.results?.[0];
    if (topResult?.formatted_address) {
      res.json({
        formattedAddress: topResult.formatted_address,
        placeId: topResult.place_id || null,
      });
      return;
    }

    res.json({
      formattedAddress: `Location near (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      fallback: true,
    });
  } catch (error) {
    console.error('Reverse geocode proxy error:', error);
    res.json({
      formattedAddress: `Location near (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      fallback: true,
    });
  }
});

// Gemini Maps Grounding: Civic Service & Hospital Finder
app.post('/api/gemini/service-finder', async (req: Request, res: Response) => {
  const query = String(req.body?.query || '').trim();
  const category = String(req.body?.category || 'All').trim();
  const rawLat = req.body?.lat !== undefined && req.body?.lat !== null ? Number(req.body.lat) : NaN;
  const rawLng = req.body?.lng !== undefined && req.body?.lng !== null ? Number(req.body.lng) : NaN;

  if (!query) {
    res.status(400).json({ error: 'Please enter a service or location query.' });
    return;
  }

  try {
    const result = await findCivicServicesWithGrounding({
      query,
      category,
      lat: Number.isFinite(rawLat) ? rawLat : DEFAULT_MAP_LAT,
      lng: Number.isFinite(rawLng) ? rawLng : DEFAULT_MAP_LNG,
    });
    res.json(result);
  } catch (error) {
    console.error('Gemini service finder error:', error);
    const status = typeof (error as { status?: unknown })?.status === 'number'
      ? (error as { status: number }).status
      : 503;
    const rawMsg = error instanceof Error ? error.message : 'Unable to fetch grounded place information right now.';
    const safeMsg = !process.env.GEMINI_API_KEY
      ? 'Gemini API key is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.'
      : rawMsg.includes('RESOURCE_EXHAUSTED') || status === 429
        ? 'Gemini API quota exceeded. Please try again shortly or upgrade your key in Settings > Secrets.'
        : 'Unable to fetch grounded place information right now. Please verify GEMINI_API_KEY in Settings > Secrets.';
    res.status(status >= 400 && status < 600 ? status : 503).json({ error: safeMsg });
  }
});

// Gemini Maps Grounding: Automatic Issue Landmark Context
app.post('/api/gemini/issue-context', requireApiAuth, async (req: AuthRequest, res: Response) => {
  const lat = Number(req.body?.lat);
  const lng = Number(req.body?.lng);
  const address = String(req.body?.address || '').trim();
  const category = String(req.body?.category || '').trim();
  const title = String(req.body?.title || '').trim();
  const trackingId = String(req.body?.trackingId || '').trim();

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    res.status(400).json({ error: 'Valid coordinates are required.' });
    return;
  }

  try {
    const result = await getIssueLandmarkContext({ lat, lng, address, category, title });

    if (trackingId && req.dbUser) {
      const existing = await findComplaintByTrackingId(trackingId);
      if (
        existing &&
        (req.dbUser.role === 'authority' || existing.user_id === req.dbUser.user_id)
      ) {
        const links: LandmarkLink[] = result.places.map((p) => ({
          title: p.title,
          uri: p.uri,
        }));
        await updateComplaintLandmarkContext(existing.complaint_id, result.text, links);
      }
    }

    res.json(result);
  } catch (error) {
    console.error('Gemini issue landmark context error:', error);
    const status = typeof (error as { status?: unknown })?.status === 'number'
      ? (error as { status: number }).status
      : 503;
    const safeMsg = !process.env.GEMINI_API_KEY
      ? 'Gemini API key is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets.'
      : 'Unable to retrieve nearby landmarks right now.';
    res.status(status >= 400 && status < 600 ? status : 503).json({ error: safeMsg });
  }
});

// =====================================================================
// PROTECTED SINGLE-ADMIN MUNICIPAL MANAGEMENT PORTAL
// =====================================================================

app.get(['/admin', '/admin/login'], (_req: Request, res: Response) => {
  res.redirect('/authority/login');
});

app.get('/admin/dashboard', (_req: Request, res: Response) => {
  res.redirect('/authority/dashboard');
});

app.get('/admin/complaints', (_req: Request, res: Response) => {
  res.redirect('/authority/complaints');
});

app.get('/admin/announcements', (_req: Request, res: Response) => {
  res.redirect('/authority/announcements');
});

async function getAdminAuthState() {
  const allowedAdminEmail = getAllowedAdminEmail();
  const configuredEnvPassword = process.env.ADMIN_PASSWORD || '';
  const hasEnvPassword = configuredEnvPassword.length > 0;
  const adminRecord = await getDesignatedAdminRecord();
  const hasDbPassword = Boolean(adminRecord?.passwordHash);
  const needsAdminSetup = !hasEnvPassword && !hasDbPassword;
  return {
    allowedAdminEmail,
    hasEnvPassword,
    adminRecord,
    needsAdminSetup,
    adminExists: !needsAdminSetup,
  };
}

app.get('/authority/login', async (req: AuthRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (isDesignatedAdminUser(req.dbUser) && req.session.portalMode === 'authority') {
    res.redirect('/authority/dashboard');
    return;
  }
  try {
    const state = await getAdminAuthState();
    res.render('authority/login', {
      allowedAdminEmail: state.allowedAdminEmail,
      needsAdminSetup: state.needsAdminSetup,
      adminExists: state.adminExists,
      error: null,
      attemptedEmail: '',
    });
  } catch (error) {
    console.error('Error loading authority login:', error);
    res.render('authority/login', {
      allowedAdminEmail: getAllowedAdminEmail(),
      needsAdminSetup: false,
      adminExists: true,
      error: 'Unable to check admin configuration right now.',
      attemptedEmail: '',
    });
  }
});

app.post('/authority/setup', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!verifySameOrigin(req)) {
    res.status(403).send('Forbidden: Invalid request origin.');
    return;
  }

  try {
    const state = await getAdminAuthState();
    const rawEmail = String(req.body?.email || '').trim();
    const submittedEmail = rawEmail.toLowerCase();
    const password = String(req.body?.password || '');
    const confirmPassword = String(req.body?.confirm_password || '');

    if (!submittedEmail || submittedEmail !== state.allowedAdminEmail) {
      res.status(403).render('authority/login', {
        allowedAdminEmail: state.allowedAdminEmail,
        needsAdminSetup: state.needsAdminSetup,
        adminExists: state.adminExists,
        error: `Access Rejected: Only ${state.allowedAdminEmail} can access the Municipal Admin portal. All other email addresses are blocked. Citizens can sign in with any Gmail via Citizen Sign In.`,
        attemptedEmail: rawEmail,
      });
      return;
    }

    if (!state.needsAdminSetup) {
      res.status(403).render('authority/login', {
        allowedAdminEmail: state.allowedAdminEmail,
        needsAdminSetup: false,
        adminExists: true,
        error: 'Admin password has already been configured. Please sign in with your password.',
        attemptedEmail: rawEmail,
      });
      return;
    }

    if (password.length < 6) {
      res.status(400).render('authority/login', {
        allowedAdminEmail: state.allowedAdminEmail,
        needsAdminSetup: true,
        adminExists: false,
        error: 'Password must be at least 6 characters long.',
        attemptedEmail: rawEmail,
      });
      return;
    }

    if (confirmPassword !== password) {
      res.status(400).render('authority/login', {
        allowedAdminEmail: state.allowedAdminEmail,
        needsAdminSetup: true,
        adminExists: false,
        error: 'Passwords do not match. Please enter the same password twice.',
        attemptedEmail: rawEmail,
      });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const adminUser = await bootstrapSingleAdminWithPassword({
      email: state.allowedAdminEmail,
      name: 'Municipal Administrator',
      passwordHash,
    });

    applyCrossSiteCookieOptions(req);
    req.session.firebaseUid = adminUser.uid;
    req.session.portalMode = 'authority';

    addFlash(
      req,
      'success',
      `Single Municipal Admin account configured for ${adminUser.email}.`
    );

    await new Promise<void>((resolve, reject) => {
      req.session.save((err) => (err ? reject(err) : resolve()));
    });

    res.redirect('/authority/dashboard');
  } catch (error) {
    console.error('Admin setup error:', error);
    res.status(500).render('authority/login', {
      allowedAdminEmail: getAllowedAdminEmail(),
      needsAdminSetup: true,
      adminExists: false,
      error: 'Unable to complete admin setup right now. Please try again.',
      attemptedEmail: String(req.body?.email || '').trim(),
    });
  }
});

app.post('/authority/login', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!verifySameOrigin(req)) {
    res.status(403).send('Forbidden: Invalid request origin.');
    return;
  }

  try {
    const state = await getAdminAuthState();
    const rawEmail = String(req.body?.email || '').trim();
    const submittedEmail = rawEmail.toLowerCase();
    const password = String(req.body?.password || '');

    if (!submittedEmail || submittedEmail !== state.allowedAdminEmail) {
      res.status(403).render('authority/login', {
        allowedAdminEmail: state.allowedAdminEmail,
        needsAdminSetup: state.needsAdminSetup,
        adminExists: state.adminExists,
        error: `Access Rejected: Only ${state.allowedAdminEmail} is permitted in the Municipal Admin portal. All other emails are rejected. Please use Citizen Sign In for citizen accounts.`,
        attemptedEmail: rawEmail,
      });
      return;
    }

    if (state.needsAdminSetup) {
      res.status(403).render('authority/login', {
        allowedAdminEmail: state.allowedAdminEmail,
        needsAdminSetup: true,
        adminExists: false,
        error: 'Please complete the one-time admin password setup below first.',
        attemptedEmail: rawEmail,
      });
      return;
    }

    let passwordValid = false;
    if (state.hasEnvPassword) {
      passwordValid = verifyEnvAdminPassword(password, process.env.ADMIN_PASSWORD || '');
    } else if (state.adminRecord?.passwordHash) {
      passwordValid = await bcrypt.compare(password, state.adminRecord.passwordHash);
    }

    if (!passwordValid) {
      res.status(401).render('authority/login', {
        allowedAdminEmail: state.allowedAdminEmail,
        needsAdminSetup: false,
        adminExists: true,
        error: 'Incorrect admin password. Access denied.',
        attemptedEmail: rawEmail,
      });
      return;
    }

    const adminUser = await ensureDesignatedAdminAccount(state.allowedAdminEmail);

    applyCrossSiteCookieOptions(req);
    req.session.firebaseUid = adminUser.uid;
    req.session.portalMode = 'authority';

    addFlash(
      req,
      'success',
      `Authority Console initialized. Signed in as ${adminUser.email}.`
    );

    await new Promise<void>((resolve, reject) => {
      req.session.save((err) => (err ? reject(err) : resolve()));
    });

    res.redirect('/authority/dashboard');
  } catch (error) {
    console.error('Admin login error:', error);
    res.status(500).render('authority/login', {
      allowedAdminEmail: getAllowedAdminEmail(),
      needsAdminSetup: false,
      adminExists: true,
      error: 'Unable to sign in right now. Please try again.',
      attemptedEmail: String(req.body?.email || '').trim(),
    });
  }
});

app.get('/authority/logout', (req: Request, res: Response) => {
  req.session.firebaseUid = undefined;
  req.session.portalMode = undefined;
  addFlash(req, 'info', 'Municipal Admin session concluded.');
  res.redirect('/');
});

app.get('/authority/dashboard', requireAuthority, async (req: AuthRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  req.session.portalMode = 'authority';
  try {
    const [allWithAuthors, historyMap, citizenCount] = await Promise.all([
      listComplaintsWithAuthors(),
      listAllComplaintHistoryMap(),
      getCitizenCount(),
    ]);
    const statuses = ['Submitted', 'Under Review', 'Assigned', 'In Progress', 'Resolved', 'Rejected'];
    const status_breakdown: Record<string, number> = {};
    for (const st of statuses) {
      status_breakdown[st] = allWithAuthors.filter((c) => c.status === st).length;
    }

    const stats = {
      total: allWithAuthors.length,
      citizen_count: citizenCount,
      waste_count: allWithAuthors.filter((c) => c.category === 'Waste Management').length,
      hospital_count: allWithAuthors.filter((c) => c.category === 'Hospital Services').length,
      road_count: allWithAuthors.filter((c) => c.category === 'Road Management').length,
      status_breakdown,
    };

    const recent_complaints = allWithAuthors.slice(0, 10).map((c) => {
      const historyList = historyMap.get(c.complaint_id) || [];
      const latestResponse = historyList.find((h) => h.previous_status !== 'None') || null;
      return {
        ...c,
        historyList,
        latestResponse,
      };
    });
    res.render('authority/dashboard', { stats, recent_complaints });
  } catch (error) {
    console.error('Authority dashboard error:', error);
    res.render('authority/dashboard', {
      stats: { total: 0, citizen_count: 0, waste_count: 0, hospital_count: 0, road_count: 0, status_breakdown: {} },
      recent_complaints: [],
    });
  }
});

app.get('/authority/complaints', requireAuthority, async (req: AuthRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  req.session.portalMode = 'authority';
  const category = String(req.query.category || 'All');
  const status = String(req.query.status || 'All');
  const search = String(req.query.search || '').trim();

  try {
    const [allComplaints, historyMap] = await Promise.all([
      listComplaintsWithAuthors(),
      listAllComplaintHistoryMap(),
    ]);

    let filtered = allComplaints;
    if (category !== 'All') {
      filtered = filtered.filter((c) => c.category === category);
    }
    if (status !== 'All') {
      filtered = filtered.filter((c) => c.status === status);
    }
    if (search) {
      const lower = search.toLowerCase();
      filtered = filtered.filter(
        (c) =>
          c.tracking_id.toLowerCase().includes(lower) ||
          c.title.toLowerCase().includes(lower) ||
          c.description.toLowerCase().includes(lower) ||
          c.readable_address.toLowerCase().includes(lower)
      );
    }

    const complaints = filtered.map((c) => {
      const historyList = historyMap.get(c.complaint_id) || [];
      const latestResponse = historyList.find((h) => h.previous_status !== 'None') || null;
      return {
        ...c,
        historyList,
        latestResponse,
      };
    });

    res.render('authority/complaints', {
      complaints,
      active_category: category,
      active_status: status,
      search,
    });
  } catch (error) {
    console.error('Authority complaints load error:', error);
    res.render('authority/complaints', {
      complaints: [],
      active_category: category,
      active_status: status,
      search,
    });
  }
});

const ALLOWED_COMPLAINT_STATUSES = new Set([
  'Submitted',
  'Under Review',
  'Assigned',
  'In Progress',
  'Resolved',
  'Rejected',
]);

app.post('/authority/complaint/update/:complaint_id', requireAuthority, async (req: AuthRequest, res: Response) => {
  const redirectTargetRaw = String(req.body.redirect_to || '').trim();
  const redirectTarget =
    redirectTargetRaw === '/authority/dashboard' ? '/authority/dashboard' : '/authority/complaints';

  try {
    const complaintId = Number(req.params.complaint_id);
    const complaint = await findComplaintById(complaintId);
    if (!complaint) {
      res.status(404).send('Complaint not found');
      return;
    }

    const authority = req.dbUser!;
    const requestedStatus = String(req.body.status || complaint.status).trim();
    const newStatus = ALLOWED_COMPLAINT_STATUSES.has(requestedStatus)
      ? requestedStatus
      : complaint.status;
    const notes = String(req.body.notes || '').trim();
    const rejectionReason = String(req.body.rejection_reason || '').trim();

    const previousStatus = complaint.status;
    await updateComplaintStatus(complaintId, newStatus);

    let finalNotes = notes;
    if (newStatus === 'Rejected' && rejectionReason) {
      finalNotes = `Rejection Reason: ${rejectionReason}. ${notes}`.trim();
    }

    await addComplaintHistoryRecord({
      complaint_id: complaint.complaint_id,
      previous_status: previousStatus,
      new_status: newStatus,
      updated_by: `Municipal Admin (${authority.name})`,
      notes: finalNotes || `Status updated to ${newStatus} by Municipal Admin.`,
    });

    let notifMsg = `Municipal Admin updated ${complaint.tracking_id} ('${complaint.title}') to '${newStatus}'.`;
    if (finalNotes) {
      notifMsg += ` Admin Response: ${finalNotes}`;
    }

    await addNotificationRecord({
      user_id: complaint.user_id,
      complaint_id: complaint.complaint_id,
      message: notifMsg,
      is_read: false,
    });

    addFlash(
      req,
      'success',
      `Complaint ${complaint.tracking_id} updated to '${newStatus}' and response sent to the citizen.`
    );
  } catch (error) {
    console.error('Authority update complaint error:', error);
    addFlash(req, 'danger', 'Failed to update complaint status. Please try again.');
  }
  res.redirect(redirectTarget);
});

app.get('/authority/services', requireAuthority, async (req: AuthRequest, res: Response) => {
  req.session.portalMode = 'authority';
  try {
    const [servicesList, announcementsList] = await Promise.all([
      listServices(),
      listAnnouncements(),
    ]);
    res.render('authority/manage_services', {
      services: servicesList,
      announcements: announcementsList,
    });
  } catch (error) {
    console.error('Authority manage services load error:', error);
    res.render('authority/manage_services', { services: [], announcements: [] });
  }
});

app.post('/authority/service/add', requireAuthority, async (req: AuthRequest, res: Response) => {
  try {
    await createServiceRecord({
      service_name: String(req.body.service_name || '').trim(),
      category: String(req.body.category || '').trim(),
      description: String(req.body.description || '').trim(),
      address: String(req.body.address || '').trim(),
      latitude: parseFloat(String(req.body.latitude || DEFAULT_MAP_LAT)) || DEFAULT_MAP_LAT,
      longitude: parseFloat(String(req.body.longitude || DEFAULT_MAP_LNG)) || DEFAULT_MAP_LNG,
      contact: String(req.body.contact || '').trim(),
      operating_hours: String(req.body.operating_hours || '').trim(),
    });
    addFlash(req, 'success', 'Service facility added successfully.');
  } catch (error) {
    console.error('Add service error:', error);
    addFlash(req, 'danger', 'Failed to add service facility.');
  }
  res.redirect('/authority/services');
});

app.post('/authority/service/delete/:service_id', requireAuthority, async (req: AuthRequest, res: Response) => {
  try {
    const serviceId = Number(req.params.service_id);
    if (!(await deleteServiceRecord(serviceId))) {
      res.status(404).send('Service not found');
      return;
    }
    addFlash(req, 'info', 'Facility deleted.');
  } catch (error) {
    console.error('Delete service error:', error);
    addFlash(req, 'danger', 'Failed to delete facility.');
  }
  res.redirect('/authority/services');
});

app.get('/authority/announcements', requireAuthority, async (req: AuthRequest, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  req.session.portalMode = 'authority';
  try {
    const announcementsList = await listAnnouncements();
    res.render('authority/announcements', {
      announcements: announcementsList,
    });
  } catch (error) {
    console.error('Authority announcements load error:', error);
    res.render('authority/announcements', { announcements: [] });
  }
});

app.post('/authority/announcement/add', requireAuthority, async (req: AuthRequest, res: Response) => {
  const rawRedirect = String(req.body.redirect_to || '').trim();
  const redirectTarget =
    rawRedirect === '/authority/services' ? '/authority/services' : '/authority/announcements';

  try {
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const category = String(req.body.category || 'General').trim() || 'General';
    const affectedArea = String(req.body.affected_area || '').trim() || 'Citywide';

    if (!title || !description) {
      addFlash(req, 'danger', 'Please provide both a title and announcement details.');
      res.redirect(redirectTarget);
      return;
    }

    await createAnnouncementRecord({
      title,
      description,
      category,
      affected_area: affectedArea,
    });
    addFlash(
      req,
      'success',
      'Announcement published successfully and is now displayed on the Citizen Portal.'
    );
  } catch (error) {
    console.error('Add announcement error:', error);
    addFlash(req, 'danger', 'Failed to publish announcement.');
  }
  res.redirect(redirectTarget);
});

app.post('/authority/announcement/delete/:announcement_id', requireAuthority, async (req: AuthRequest, res: Response) => {
  const rawRedirect = String(req.body.redirect_to || '').trim();
  const redirectTarget =
    rawRedirect === '/authority/services' ? '/authority/services' : '/authority/announcements';

  try {
    const announcementId = Number(req.params.announcement_id);
    if (!(await deleteAnnouncementRecord(announcementId))) {
      res.status(404).send('Announcement not found');
      return;
    }
    addFlash(req, 'info', 'Announcement removed from Citizen Portal.');
  } catch (error) {
    console.error('Delete announcement error:', error);
    addFlash(req, 'danger', 'Failed to delete announcement.');
  }
  res.redirect(redirectTarget);
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`SmartCity Connect server running on http://0.0.0.0:${PORT}`);
});
