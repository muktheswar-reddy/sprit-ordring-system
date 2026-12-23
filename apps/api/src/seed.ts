import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { initDb, query, closeDb } from './db.js';
import { hashPassword, hashQrToken, randomTokenHex } from './crypto.js';

const RESTAURANT_ID = '11111111-1111-4111-8111-111111111111';

const STATIONS = [
  { id: '22222222-2222-4222-8222-000000000001', code: 'MAIN_KITCHEN', name: 'Main Kitchen', sort: 1 },
  { id: '22222222-2222-4222-8222-000000000002', code: 'TANDOOR', name: 'Tandoor', sort: 2 },
  { id: '22222222-2222-4222-8222-000000000003', code: 'BEVERAGES', name: 'Beverages', sort: 3 },
];

const CATEGORIES = [
  { id: '33333333-3333-4333-8333-000000000001', slug: 'starters', name: 'Starters', sort: 1 },
  { id: '33333333-3333-4333-8333-000000000002', slug: 'main-course', name: 'Main Course', sort: 2 },
  { id: '33333333-3333-4333-8333-000000000003', slug: 'breads', name: 'Breads', sort: 3 },
  { id: '33333333-3333-4333-8333-000000000004', slug: 'rice-biryani', name: 'Rice & Biryani', sort: 4 },
  { id: '33333333-3333-4333-8333-000000000005', slug: 'beverages', name: 'Beverages', sort: 5 },
  { id: '33333333-3333-4333-8333-000000000006', slug: 'desserts', name: 'Desserts', sort: 6 },
];

interface SeedDish {
  id: string;
  cat: string;
  station: string;
  name: string;
  desc: string;
  diet: 'VEG' | 'EGG' | 'NON_VEG';
  pricePaise: number;
  spice: 'MILD' | 'MEDIUM' | 'SPICY' | 'EXTRA_SPICY';
  popular?: boolean;
  image: string;
  variants?: Array<{ label: string; delta: number; def?: boolean }>;
  addons?: Array<{ name: string; price: number }>;
}

const DISHES: SeedDish[] = [
  // Starters
  {
    id: '44444444-4444-4444-8444-000000000001',
    cat: CATEGORIES[0]!.id,
    station: STATIONS[0]!.id,
    name: 'Andhra Chilli Chicken',
    desc: 'Fiery Guntur-style chicken tossed with green chillies, curry leaves and garlic.',
    diet: 'NON_VEG',
    pricePaise: 29000,
    spice: 'SPICY',
    popular: true,
    image: '/images/dishes/chilli-chicken.jpg',
    variants: [
      { label: 'Half', delta: -10000 },
      { label: 'Full', delta: 0, def: true },
    ],
    addons: [{ name: 'Extra Curry Leaf Tadka', price: 3000 }],
  },
  {
    id: '44444444-4444-4444-8444-000000000002',
    cat: CATEGORIES[0]!.id,
    station: STATIONS[1]!.id,
    name: 'Paneer Tikka Angara',
    desc: 'Charcoal-grilled cottage cheese cubes marinated in smoked hung curd and spices.',
    diet: 'VEG',
    pricePaise: 27000,
    spice: 'MEDIUM',
    popular: true,
    image: '/images/dishes/paneer-tikka.jpg',
    addons: [{ name: 'Mint Chutney Bowl', price: 2500 }],
  },
  {
    id: '44444444-4444-4444-8444-000000000003',
    cat: CATEGORIES[0]!.id,
    station: STATIONS[0]!.id,
    name: 'Gobi 65 (Crisp)',
    desc: 'Golden crisp cauliflower florets coated in spicy South Indian masala.',
    diet: 'VEG',
    pricePaise: 21000,
    spice: 'MEDIUM',
    image: '/images/dishes/gobi-65.jpg',
  },
  {
    id: '44444444-4444-4444-8444-000000000004',
    cat: CATEGORIES[0]!.id,
    station: STATIONS[0]!.id,
    name: 'Egg Pepper Roast',
    desc: 'Boiled eggs pan-roasted in cracked Tellicherry black pepper and caramelized onion.',
    diet: 'EGG',
    pricePaise: 22000,
    spice: 'SPICY',
    image: '/images/dishes/egg-roast.jpg',
  },

  // Main Course
  {
    id: '44444444-4444-4444-8444-000000000005',
    cat: CATEGORIES[1]!.id,
    station: STATIONS[0]!.id,
    name: 'Amaravati Chicken Curry',
    desc: 'Signature homestyle Andhra gravy simmered with roasted coriander, poppy & ghee.',
    diet: 'NON_VEG',
    pricePaise: 32000,
    spice: 'SPICY',
    popular: true,
    image: '/images/dishes/butter-chicken.jpg',
    variants: [
      { label: 'Half', delta: -12000 },
      { label: 'Full', delta: 0, def: true },
    ],
    addons: [{ name: 'Extra Ghee Drizzle', price: 3500 }],
  },
  {
    id: '44444444-4444-4444-8444-000000000006',
    cat: CATEGORIES[1]!.id,
    station: STATIONS[0]!.id,
    name: 'Paneer Butter Masala',
    desc: 'Velvety tomato-cashew gravy finished with butter, kasuri methi and cream.',
    diet: 'VEG',
    pricePaise: 28000,
    spice: 'MILD',
    popular: true,
    image: '/images/dishes/paneer-masala.jpg',
    addons: [{ name: 'Extra Butter', price: 2500 }],
  },
  {
    id: '44444444-4444-4444-8444-000000000007',
    cat: CATEGORIES[1]!.id,
    station: STATIONS[0]!.id,
    name: 'Gongura Mutton Masala',
    desc: 'Slow-braised tender mutton in tangy sorrel leaf (gongura) coastal spice paste.',
    diet: 'NON_VEG',
    pricePaise: 42000,
    spice: 'EXTRA_SPICY',
    popular: true,
    image: '/images/dishes/gongura-mutton.jpg',
  },
  {
    id: '44444444-4444-4444-8444-000000000008',
    cat: CATEGORIES[1]!.id,
    station: STATIONS[0]!.id,
    name: 'Dal Tadka (Ghee)',
    desc: 'Yellow toor & moong lentils tempered with cumin, garlic, hing and red chillies.',
    diet: 'VEG',
    pricePaise: 21000,
    spice: 'MEDIUM',
    image: '/images/dishes/dal-tadka.jpg',
  },

  // Breads
  {
    id: '44444444-4444-4444-8444-000000000009',
    cat: CATEGORIES[2]!.id,
    station: STATIONS[1]!.id,
    name: 'Butter Garlic Naan',
    desc: 'Blistered clay-oven flatbread brushed with minced garlic and cultured butter.',
    diet: 'VEG',
    pricePaise: 6500,
    spice: 'MILD',
    popular: true,
    image: '/images/dishes/garlic-naan.jpg',
  },
  {
    id: '44444444-4444-4444-8444-000000000010',
    cat: CATEGORIES[2]!.id,
    station: STATIONS[1]!.id,
    name: 'Tandoori Butter Roti',
    desc: 'Whole-wheat flatbread baked crisp in the charcoal tandoor.',
    diet: 'VEG',
    pricePaise: 4500,
    spice: 'MILD',
    image: '/images/dishes/tandoori-roti.jpg',
  },
  {
    id: '44444444-4444-4444-8444-000000000011',
    cat: CATEGORIES[2]!.id,
    station: STATIONS[1]!.id,
    name: 'Malabar Parotta',
    desc: 'Flaky, layered South Indian flatbread served hot off the griddle.',
    diet: 'VEG',
    pricePaise: 6000,
    spice: 'MILD',
    image: '/images/dishes/garlic-naan.jpg',
  },

  // Rice & Biryani
  {
    id: '44444444-4444-4444-8444-000000000012',
    cat: CATEGORIES[3]!.id,
    station: STATIONS[0]!.id,
    name: 'Amaravati Chicken Dum Biryani',
    desc: 'Fragrant aged basmati layered with spiced chicken, saffron, mint and fried onions.',
    diet: 'NON_VEG',
    pricePaise: 34000,
    spice: 'MEDIUM',
    popular: true,
    image: '/images/dishes/chicken-biryani.jpg',
    variants: [
      { label: 'Regular', delta: 0, def: true },
      { label: 'Large (Serves 2)', delta: 18000 },
    ],
    addons: [
      { name: 'Extra Mirchi ka Salan', price: 3000 },
      { name: 'Boiled Egg', price: 2500 },
    ],
  },
  {
    id: '44444444-4444-4444-8444-000000000013',
    cat: CATEGORIES[3]!.id,
    station: STATIONS[0]!.id,
    name: 'Subz Hyderabadi Biryani',
    desc: 'Aromatic vegetable and paneer dum biryani served with cooling onion raita.',
    diet: 'VEG',
    pricePaise: 26000,
    spice: 'MEDIUM',
    image: '/images/dishes/veg-biryani.jpg',
    variants: [
      { label: 'Regular', delta: 0, def: true },
      { label: 'Large (Serves 2)', delta: 14000 },
    ],
  },
  {
    id: '44444444-4444-4444-8444-000000000014',
    cat: CATEGORIES[3]!.id,
    station: STATIONS[0]!.id,
    name: 'Andhra Podi Ghee Rice',
    desc: 'Steamed sona masoori rice tossed with roasted spice podi and aromatic cow ghee.',
    diet: 'VEG',
    pricePaise: 19000,
    spice: 'SPICY',
    image: '/images/dishes/veg-biryani.jpg',
  },

  // Beverages
  {
    id: '44444444-4444-4444-8444-000000000015',
    cat: CATEGORIES[4]!.id,
    station: STATIONS[2]!.id,
    name: 'Alphonso Mango Lassi',
    desc: 'Thick churned yogurt blended with ripe Alphonso mango pulp and saffron.',
    diet: 'VEG',
    pricePaise: 11000,
    spice: 'MILD',
    popular: true,
    image: '/images/dishes/mango-lassi.jpg',
  },
  {
    id: '44444444-4444-4444-8444-000000000016',
    cat: CATEGORIES[4]!.id,
    station: STATIONS[2]!.id,
    name: 'South Indian Filter Coffee',
    desc: 'Freshly brewed chicory coffee frothed with creamy farm milk.',
    diet: 'VEG',
    pricePaise: 6000,
    spice: 'MILD',
    image: '/images/dishes/filter-coffee.jpg',
  },
  {
    id: '44444444-4444-4444-8444-000000000017',
    cat: CATEGORIES[4]!.id,
    station: STATIONS[2]!.id,
    name: 'Fresh Lime Soda (Mint)',
    desc: 'Chilled sparkling lime with crushed mint leaves — sweet, salted or mixed.',
    diet: 'VEG',
    pricePaise: 7500,
    spice: 'MILD',
    image: '/images/dishes/mango-lassi.jpg',
  },

  // Desserts
  {
    id: '44444444-4444-4444-8444-000000000018',
    cat: CATEGORIES[5]!.id,
    station: STATIONS[2]!.id,
    name: 'Double Ka Meetha',
    desc: 'Warm Hyderabadi saffron-cardamom bread pudding topped with toasted pistachios.',
    diet: 'VEG',
    pricePaise: 13000,
    spice: 'MILD',
    popular: true,
    image: '/images/dishes/gulab-jamun.jpg',
  },
];

export interface BenchQrRecord {
  code: string;
  label: string;
  capacity: number;
  rawToken: string;
  url: string;
}

export async function runSeed(opts?: { silent?: boolean }): Promise<BenchQrRecord[]> {
  await initDb();

  // 1. Restaurant
  await query(
    `INSERT INTO restaurants (id, brand_name, legal_name, address, city, phone, gstin, fssai_number, tax_mode, invoice_prefix, current_fy, demo_mode_allowed)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (id) DO NOTHING`,
    [
      RESTAURANT_ID,
      'Global Amaravati',
      'Global Amaravati Hospitality (Sample)',
      'No. 42, Indiranagar 100 Feet Road, Bengaluru 560038',
      'Bengaluru',
      '+91 80 4123 5678',
      '29ABCDE1234F1Z5', // Sample placeholder GSTIN
      '11223344556677',  // Sample 14-digit FSSAI placeholder
      'REGULAR_5',
      'GA',
      '26-27',
      !config.isProd,
    ],
  );

  // 2. Stations
  for (const st of STATIONS) {
    await query(
      `INSERT INTO stations (id, restaurant_id, code, name, sort_order)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
      [st.id, RESTAURANT_ID, st.code, st.name, st.sort],
    );
  }

  // 3. Categories
  for (const cat of CATEGORIES) {
    await query(
      `INSERT INTO menu_categories (id, restaurant_id, slug, name, sort_order)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING`,
      [cat.id, RESTAURANT_ID, cat.slug, cat.name, cat.sort],
    );
  }

  // 4. Dishes, Variants, Add-ons
  let dishSort = 1;
  for (const d of DISHES) {
    await query(
      `INSERT INTO menu_items (
        id, restaurant_id, category_id, station_id, name, description,
        dietary_type, base_price_paise, spice_default, is_popular, image_path, sort_order
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (id) DO UPDATE SET image_path = EXCLUDED.image_path`,
      [
        d.id,
        RESTAURANT_ID,
        d.cat,
        d.station,
        d.name,
        d.desc,
        d.diet,
        d.pricePaise,
        d.spice,
        Boolean(d.popular),
        d.image,
        dishSort++,
      ],
    );

    if (d.variants) {
      let vIdx = 0;
      for (const v of d.variants) {
        const vId = `55555555-5555-4555-8555-${String(dishSort).padStart(4, '0')}${String(++vIdx).padStart(8, '0')}`;
        await query(
          `INSERT INTO item_variants (id, menu_item_id, label, price_delta_paise, is_default, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
          [vId, d.id, v.label, v.delta, Boolean(v.def), vIdx],
        );
      }
    }

    if (d.addons) {
      let aIdx = 0;
      for (const a of d.addons) {
        const aId = `66666666-6666-4666-8666-${String(dishSort).padStart(4, '0')}${String(++aIdx).padStart(8, '0')}`;
        await query(
          `INSERT INTO addons (id, menu_item_id, name, price_paise)
           VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING`,
          [aId, d.id, a.name, a.price],
        );
      }
    }
  }

  // 5. Exactly 10 indoor benches (B01..B10) with 10 unique 128-bit QR tokens
  fs.mkdirSync(config.dataDir, { recursive: true });
  const qrFile = path.join(config.dataDir, 'bench-qrs.json');
  let existingQrs: BenchQrRecord[] = [];
  if (fs.existsSync(qrFile)) {
    try {
      existingQrs = JSON.parse(fs.readFileSync(qrFile, 'utf8')) as BenchQrRecord[];
    } catch {
      existingQrs = [];
    }
  }

  const benchRecords: BenchQrRecord[] = [];
  for (let i = 1; i <= config.benchCount; i++) {
    const code = `B${String(i).padStart(2, '0')}`;
    const label = `Bench ${String(i).padStart(2, '0')}`;
    const capacity = i <= 6 ? 4 : 6; // 6 benches x 4 seats + 4 benches x 6 seats = 48 seats
    const tableId = `77777777-7777-4777-8777-0000000000${String(i).padStart(2, '0')}`;

    const existingRow = await query<{ id: string }>('SELECT id FROM tables WHERE code = $1', [code]);
    const prevRecord = existingQrs.find((r) => r.code === code);
    const rawToken = prevRecord?.rawToken ?? randomTokenHex(16); // 128-bit token
    const tokenHash = hashQrToken(rawToken);

    if (existingRow.rows.length === 0) {
      await query(
        `INSERT INTO tables (id, restaurant_id, code, label, capacity, zone, qr_token_hash, qr_version, active)
         VALUES ($1,$2,$3,$4,$5,'Indoor',$6,1,true)`,
        [tableId, RESTAURANT_ID, code, label, capacity, tokenHash],
      );
    }

    benchRecords.push({
      code,
      label,
      capacity,
      rawToken,
      url: `${config.publicBaseUrl}/t/${rawToken}`,
    });
  }

  fs.writeFileSync(qrFile, JSON.stringify(benchRecords, null, 2), 'utf8');

  // 6. Staff accounts (development/staging only — production forces fresh owner setup)
  if (!config.isProd) {
    const devUsers = [
      { id: '88888888-8888-4888-8888-000000000001', username: 'owner', name: 'Rao (Owner)', role: 'OWNER', pass: 'Amaravati@Owner1' },
      { id: '88888888-8888-4888-8888-000000000002', username: 'cashier', name: 'Lakshmi (Cashier)', role: 'CASHIER', pass: 'Amaravati@Cash1' },
      { id: '88888888-8888-4888-8888-000000000003', username: 'waiter', name: 'Rahul (Waiter)', role: 'WAITER', pass: 'Amaravati@Wait1' },
      { id: '88888888-8888-4888-8888-000000000004', username: 'kitchen', name: 'Chef Karthik', role: 'KITCHEN', pass: 'Amaravati@Chef1' },
    ];
    for (const u of devUsers) {
      await query(
        `INSERT INTO staff_users (id, restaurant_id, username, display_name, role, password_hash, totp_enabled, active)
         VALUES ($1,$2,$3,$4,$5,$6,false,true)
         ON CONFLICT (username) DO NOTHING`,
        [u.id, RESTAURANT_ID, u.username, u.name, u.role, hashPassword(u.pass)],
      );
    }
  }

  if (!opts?.silent) {
    console.log(`Seeded Global Amaravati: ${STATIONS.length} stations, ${CATEGORIES.length} categories, ${DISHES.length} dishes, ${benchRecords.length} benches (B01-B10).`);
    console.log(`QR manifest written to ${qrFile}`);
  }
  return benchRecords;
}

import { fileURLToPath } from 'node:url';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runSeed()
    .then(() => closeDb())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
