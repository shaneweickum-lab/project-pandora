export type SectorId =
  | 'agriculture' | 'mining' | 'utilities' | 'construction' | 'manufacturing'
  | 'wholesale' | 'retail' | 'transportation' | 'information' | 'finance'
  | 'realestate' | 'professional' | 'management' | 'administrative' | 'education'
  | 'health' | 'arts' | 'accommodation' | 'other' | 'public';

export interface SectorDef {
  id: SectorId;
  naics: string;
  name: string;
  /** relative share of local employment (normalized over eligible sectors) */
  empShare: number;
  /** annual revenue per employee, USD */
  rpe: number;
  /** payroll as share of revenue */
  payrollShare: number;
  /** baseline operating margin (share of revenue) */
  margin: number;
  /** 0-100 baseline share of tasks technically and legally automatable */
  readiness: number;
  /** 0 none, 1 licensing, 2 heavy, 3 statutory oversight */
  regLevel: 0 | 1 | 2 | 3;
  /** public-service project rather than private ownership */
  publicService?: boolean;
  nouns: string[];
}

export const SECTORS: SectorDef[] = [
  { id: 'agriculture', naics: '11', name: 'Agriculture, forestry, fishing and hunting', empShare: 1, rpe: 150000, payrollShare: 0.28, margin: 0.07, readiness: 55, regLevel: 1, nouns: ['Orchards', 'Dairy', 'Grain Co-op', 'Timber', 'Growers'] },
  { id: 'mining', naics: '21', name: 'Mining, quarrying, oil and gas extraction', empShare: 0.5, rpe: 600000, payrollShare: 0.22, margin: 0.15, readiness: 60, regLevel: 2, nouns: ['Aggregate', 'Quarry', 'Extraction', 'Gravel & Stone'] },
  { id: 'utilities', naics: '22', name: 'Utilities', empShare: 0.6, rpe: 700000, payrollShare: 0.2, margin: 0.14, readiness: 50, regLevel: 3, nouns: ['Power & Light', 'Water Works', 'Gas Service', 'Grid Cooperative'] },
  { id: 'construction', naics: '23', name: 'Construction', empShare: 6, rpe: 220000, payrollShare: 0.32, margin: 0.06, readiness: 35, regLevel: 2, nouns: ['Builders', 'Contracting', 'Paving', 'Roofing & Frame'] },
  { id: 'manufacturing', naics: '31-33', name: 'Manufacturing', empShare: 9, rpe: 330000, payrollShare: 0.24, margin: 0.09, readiness: 70, regLevel: 1, nouns: ['Works', 'Fabrication', 'Foundry', 'Plastics', 'Mills'] },
  { id: 'wholesale', naics: '42', name: 'Wholesale trade', empShare: 4, rpe: 600000, payrollShare: 0.1, margin: 0.05, readiness: 72, regLevel: 0, nouns: ['Supply', 'Distribution', 'Trading Co.', 'Wholesale'] },
  { id: 'retail', naics: '44-45', name: 'Retail trade', empShare: 11, rpe: 200000, payrollShare: 0.14, margin: 0.04, readiness: 68, regLevel: 0, nouns: ['Mercantile', 'Market', 'Hardware', 'Outfitters', 'Grocers'] },
  { id: 'transportation', naics: '48-49', name: 'Transportation and warehousing', empShare: 5, rpe: 190000, payrollShare: 0.3, margin: 0.07, readiness: 62, regLevel: 2, nouns: ['Freight', 'Logistics', 'Transit Lines', 'Warehousing'] },
  { id: 'information', naics: '51', name: 'Information', empShare: 2, rpe: 400000, payrollShare: 0.3, margin: 0.14, readiness: 80, regLevel: 1, nouns: ['Media', 'Telecom', 'Data Services', 'Press & Broadcast'] },
  { id: 'finance', naics: '52', name: 'Finance and insurance', empShare: 5, rpe: 420000, payrollShare: 0.26, margin: 0.16, readiness: 75, regLevel: 3, nouns: ['Credit Union', 'Savings & Trust', 'Mutual Insurance', 'Bancorp'] },
  { id: 'realestate', naics: '53', name: 'Real estate and rental services', empShare: 2, rpe: 350000, payrollShare: 0.15, margin: 0.18, readiness: 65, regLevel: 1, nouns: ['Properties', 'Realty', 'Rentals', 'Land & Lease'] },
  { id: 'professional', naics: '54', name: 'Professional, scientific and technical services', empShare: 7, rpe: 200000, payrollShare: 0.55, margin: 0.12, readiness: 66, regLevel: 1, nouns: ['Associates', 'Engineering', 'Laboratories', 'Consulting', 'Legal Partners'] },
  { id: 'management', naics: '55', name: 'Management of companies and enterprises', empShare: 2, rpe: 300000, payrollShare: 0.45, margin: 0.15, readiness: 58, regLevel: 1, nouns: ['Holdings', 'Group', 'Capital Partners', 'Enterprises'] },
  { id: 'administrative', naics: '56', name: 'Administrative, support and waste management services', empShare: 6, rpe: 110000, payrollShare: 0.5, margin: 0.07, readiness: 64, regLevel: 1, nouns: ['Staffing', 'Sanitation', 'Facility Services', 'Reclamation'] },
  { id: 'education', naics: '61', name: 'Educational services', empShare: 9, rpe: 110000, payrollShare: 0.62, margin: 0.04, readiness: 38, regLevel: 3, nouns: ['Academy', 'Learning Center', 'Trade Institute', 'Prep School'] },
  { id: 'health', naics: '62', name: 'Health care and social assistance', empShare: 16, rpe: 130000, payrollShare: 0.55, margin: 0.06, readiness: 32, regLevel: 3, nouns: ['Medical Center', 'Family Clinic', 'Care Services', 'Regional Hospital', 'Home Health'] },
  { id: 'arts', naics: '71', name: 'Arts, entertainment and recreation', empShare: 2, rpe: 100000, payrollShare: 0.4, margin: 0.08, readiness: 42, regLevel: 0, nouns: ['Theatre', 'Recreation Center', 'Arena', 'Gallery & Studio'] },
  { id: 'accommodation', naics: '72', name: 'Accommodation and food services', empShare: 8, rpe: 70000, payrollShare: 0.33, margin: 0.05, readiness: 52, regLevel: 1, nouns: ['Inn', 'Kitchen', 'Diner', 'Lodge', 'Catering'] },
  { id: 'other', naics: '81', name: 'Other services', empShare: 4, rpe: 90000, payrollShare: 0.4, margin: 0.08, readiness: 48, regLevel: 0, nouns: ['Repair', 'Salon', 'Cleaners', 'Service Co.'] },
  { id: 'public', naics: '92', name: 'Public administration', empShare: 4, rpe: 120000, payrollShare: 0.7, margin: 0.02, readiness: 40, regLevel: 3, publicService: true, nouns: ['Records Office', 'Permitting Bureau', 'Public Works Project', 'Municipal Services Project'] },
];

export const SECTOR_BY_ID: Record<SectorId, SectorDef> =
  Object.fromEntries(SECTORS.map(s => [s.id, s])) as Record<SectorId, SectorDef>;

export const ALL_SECTOR_IDS: SectorId[] = SECTORS.map(s => s.id);
