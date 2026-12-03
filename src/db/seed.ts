import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  announcements,
  complaintHistory,
  complaints,
  notifications,
  services,
  users,
} from './schema.ts';

let seedPromise: Promise<void> | null = null;
let seedCompleted = false;

export async function ensureSeeded(): Promise<void> {
  if (seedCompleted) return;
  if (!seedPromise) {
    seedPromise = runSeed()
      .then(() => {
        seedCompleted = true;
      })
      .catch((err) => {
        seedPromise = null;
        console.error('Seed check error:', err);
      });
  }
  await seedPromise;
}

async function runSeed(): Promise<void> {
  const [{ value: serviceCount }] = await db.select({ value: count() }).from(services);
  const [{ value: announcementCount }] = await db.select({ value: count() }).from(announcements);

  if (serviceCount === 0) {
    const servicesData: Array<[string, string, string, string, number, number, string, string]> = [
      ['Central Solid Waste Processing Plant', 'Waste Management', 'Mechanical composting, daily collection hub, dry and wet segregation facility.', '8th Main, Koramangala 4th Block, Bengaluru', 12.9352, 77.6245, '080-25530112', 'Daily 6:00 AM - 2:00 PM'],
      ['Indiranagar Dry Waste Collection Centre', 'Waste Management', 'Neighborhood recycling, plastic sorting, e-waste drop-off counter.', '100ft Road, HAL 2nd Stage, Indiranagar, Bengaluru', 12.9784, 77.6408, '080-25219944', 'Mon-Sat 7:00 AM - 4:00 PM'],
      ['Jayanagar Community Bio-Digester Depot', 'Waste Management', 'Biogas generation from kitchen organic refuse, ward collection depot.', '32nd Cross, 4th Block, Jayanagar, Bengaluru', 12.9298, 77.5833, '080-26638890', 'Daily 6:30 AM - 1:30 PM'],
      ['Malleshwaram Resource Recovery Facility', 'Waste Management', 'Zero-landfill pilot depot, citizen compost pickup counter.', '15th Cross, Margosa Road, Malleshwaram, Bengaluru', 12.9982, 77.5711, '080-23345512', 'Mon-Sun 6:00 AM - 3:00 PM'],
      ['Whitefield Automated Compactor Station', 'Waste Management', 'High-capacity hydraulic compactors, covered transfer containers.', 'ITPL Main Road, Hope Farm Junction, Whitefield, Bengaluru', 12.9855, 77.7432, '080-28456671', '24/7 Automated'],
      ['Victoria Multi-Speciality Government Hospital', 'Hospital Services', 'Verified 24/7 Trauma Care, 150 ICU Beds, Emergency Surgery, Cardiology & Blood Bank.', 'Fort Road, Near City Market, Kalasipalya, Bengaluru', 12.9629, 77.5753, '108 / 080-26701150', '24/7 Emergency & Inpatient'],
      ['Bowring & Lady Curzon Civil Hospital', 'Hospital Services', '24/7 Casualty Desk, Pediatrics, Gynecology, General Medicine, Diagnostic Imaging & Dialysis.', 'Lady Curzon Road, Tasker Town, Shivajinagar, Bengaluru', 12.9822, 77.6047, '108 / 080-25591325', '24/7 Emergency Services'],
      ['KC General District Hospital', 'Hospital Services', 'Maternity wing, Neonatal ICU, Orthopedic trauma, round-the-clock pharmacy.', '5th Cross, Malleshwaram West, Bengaluru', 13.0034, 77.5684, '108 / 080-23341771', '24/7 Emergency Ward'],
      ['Jayanagar General Government Hospital', 'Hospital Services', 'Cardiac ICU, Ophthalmology, Nephrology, 24-hour pathology lab and free generic pharmacy.', 'Near 4th T Block Bus Stand, Jayanagar, Bengaluru', 12.9234, 77.5902, '108 / 080-26563355', '24/7 Casualty & OPD'],
      ['Sri Jayadeva Institute of Cardiovascular Sciences', 'Hospital Services', 'Premier cardiac institute, emergency cath labs, pediatric cardiology, 24/7 CCU.', 'Bannerghatta Main Road, Jayanagar 9th Block, Bengaluru', 12.9198, 77.5991, '108 / 080-22977400', '24/7 Cardiac Emergency'],
      ['Outer Ring Road (Silk Board - Marathahalli)', 'Road Management', 'Continuous asphalt patching underway between Bellandur & Kadubeesanahalli. Speed limit 40 km/h.', 'Central Silk Board to Marathahalli Flyover, Bengaluru', 12.9279, 77.6833, '080-22942222', '24/7 Traffic Surveillance'],
      ['MG Road & Brigade Commercial Boulevard', 'Road Management', 'Newly resurfaced bituminous asphalt, smart traffic signaling, clear pedestrian walkways.', 'MG Road Metro Station to Trinity Circle, Bengaluru', 12.9756, 77.6066, '080-22942444', '24/7 Monitored - Good Condition'],
      ['Old Airport Road Repair Corridor', 'Road Management', 'Night pothole filling and storm-drain concrete reinforcement. Restricted lanes 11:00 PM - 5:00 AM.', 'Domlur Flyover to HAL Main Gate, Bengaluru', 12.9611, 77.6481, '080-22942555', 'Active Repair Zone'],
      ['West of Chord Arterial Section', 'Road Management', 'Reinforced manhole covers installed, reflective lane markings repainted, zero reported potholes.', 'Rajajinagar 1st Block to Mahalakshmi Layout, Bengaluru', 13.0078, 77.5519, '080-22942666', '24/7 Monitored - Good Condition'],
      ['Bannerghatta Main Road Transit Stretch', 'Road Management', 'Underground utility pipeline work near Guruguntepalya junction. Commuters urged to follow diversions.', 'Dairy Circle to Sagar Hospital Junction, Bengaluru', 12.9321, 77.5982, '080-22942777', 'Caution - Work In Progress'],
    ];

    await db.insert(services).values(
      servicesData.map(([serviceName, category, description, address, latitude, longitude, contact, operatingHours]) => ({
        serviceName,
        category,
        description,
        address,
        latitude,
        longitude,
        contact,
        operatingHours,
      }))
    );
  }

  const now = Date.now();
  const daysAgo = (d: number) => new Date(now - d * 24 * 60 * 60 * 1000);
  const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000);

  if (announcementCount === 0) {
    await db.insert(announcements).values([
      {
        title: 'Door-to-Door Wet & Dry Waste Segregation Drive',
        description: 'Citizens are requested to segregate waste into dry, wet, and sanitary categories before 7:30 AM handover. Free composting bins are available at ward offices.',
        category: 'Waste Management',
        affectedArea: 'All 198 Municipal Wards',
        createdAt: daysAgo(1),
      },
      {
        title: '24/7 Emergency Hospital & Cardiac Desks Operational',
        description: 'All city government hospitals have updated emergency contact desks and ambulance units. In any critical health emergency, call 108 or direct hospital helplines immediately.',
        category: 'Hospital Services',
        affectedArea: 'Citywide Health Centers',
        createdAt: daysAgo(2),
      },
      {
        title: 'Night Resurfacing & Pothole Repair on Old Airport Road',
        description: 'Road maintenance teams are carrying out nocturnal asphalt resurfacing from 11:00 PM to 5:00 AM. Commuters are advised to exercise caution and heed detour signs.',
        category: 'Road Management',
        affectedArea: 'Old Airport Road - Domlur Corridor',
        createdAt: hoursAgo(12),
      },
      {
        title: 'Monsoon 48-Hour Rapid Pothole Patching Program',
        description: 'Citizens can report potholes with camera photographs and GPS geotags. Emergency flying squads deployed for 48-hour resolution of critical potholes.',
        category: 'Road Management',
        affectedArea: 'Major Arterial & Ring Roads',
        createdAt: hoursAgo(6),
      },
    ]);
  }

  const [{ value: complaintCount }] = await db.select({ value: count() }).from(complaints);
  if (complaintCount === 0) {
    const [demoCitizen] = await db
      .insert(users)
      .values({
        uid: 'seed-citizen-ramesh',
        email: 'ramesh.kumar@example.com',
        name: 'Ramesh Kumar',
        mobileNumber: '9876543210',
        role: 'citizen',
        createdAt: daysAgo(7),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { name: 'Ramesh Kumar' },
      })
      .returning();

    const sampleComplaints: Array<[string, string, string, string, string, number, number, number, string, Date]> = [
      [
        'SCC-WST-20261102-1001',
        'Waste Management',
        'Overflowing Community Garbage Bin on 4th Main',
        'Community dumpster is completely overflowing and waste is scattered onto pedestrian walkway.',
        'Near 4th Main Junction, Koramangala 3rd Block, Bengaluru',
        12.9344,
        77.6211,
        15.0,
        'Resolved',
        daysAgo(6),
      ],
      [
        'SCC-ROD-20261105-1002',
        'Road Management',
        'Dangerous Deep Pothole Near EcoSpace Flyover',
        'Pothole filled with rainwater causing two-wheelers to slip. Needs asphalt patching.',
        'Outer Ring Road near Bellandur EcoSpace, Bengaluru',
        12.9288,
        77.6845,
        12.0,
        'In Progress',
        daysAgo(3),
      ],
      [
        'SCC-HSP-20261108-1003',
        'Hospital Services',
        'Outdated Emergency Telephone Line for Casualty Desk',
        'The landline number listed for Jayanagar General casualty was disconnected.',
        'Jayanagar General Hospital premises, Bengaluru',
        12.9234,
        77.5902,
        20.0,
        'Under Review',
        daysAgo(1),
      ],
    ];

    for (const [trackingId, category, title, description, readableAddress, latitude, longitude, locationAccuracy, status, createdAt] of sampleComplaints) {
      const [inserted] = await db
        .insert(complaints)
        .values({
          trackingId,
          userId: demoCitizen.id,
          category,
          title,
          description,
          imagePath: null,
          latitude,
          longitude,
          locationAccuracy,
          readableAddress,
          status,
          createdAt,
        })
        .onConflictDoNothing({ target: complaints.trackingId })
        .returning();

      if (inserted) {
        await db.insert(complaintHistory).values({
          complaintId: inserted.complaintId,
          previousStatus: 'None',
          newStatus: status,
          updatedBy: 'Municipal Desk',
          notes: 'Grievance recorded with supporting location data.',
          updatedAt: createdAt,
        });

        if (status === 'Resolved') {
          await db.insert(notifications).values({
            userId: demoCitizen.id,
            complaintId: inserted.complaintId,
            message: `Your complaint ${trackingId} ('${title}') has been Resolved by municipal teams.`,
            isRead: false,
            createdAt,
          });
        }
      }
    }
  }
}
