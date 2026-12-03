// categories.js — The starting categories, their colours, the starter
// keyword rules, and the logic that sorts a transaction into a category.
//
// Colours: each category uses one "slot" (1–8) from a colour set that was
// checked to stay distinguishable for colour-blind eyes, in light and dark
// mode. The actual colours live in css/app.css as --c1 … --c8, so every
// chart and list uses exactly the same colour for the same category.
// Slot 0 is a neutral grey for Other, Income, Savings and Transfer.

import { normText, keywordMatches } from './util.js';

// kind: 'spend' counts as spending, 'income' as money in,
//       'saving' is money put into (or taken out of) your savings: not spending,
//                but it's subtracted from what's left over,
//       'transfer' is left out of everything (card payments, moving your own money)
export const DEFAULT_CATEGORIES = [
  { id: 'food', name: 'Food', slot: 1, emoji: '🍔', kind: 'spend' },
  { id: 'transport', name: 'Transport', slot: 2, emoji: '🚗', kind: 'spend' },
  { id: 'entertainment', name: 'Entertainment', slot: 3, emoji: '🎬', kind: 'spend' },
  { id: 'subscriptions', name: 'Subscriptions', slot: 4, emoji: '📺', kind: 'spend' },
  { id: 'shopping', name: 'Shopping', slot: 5, emoji: '🛍️', kind: 'spend' },
  { id: 'bills', name: 'Bills', slot: 6, emoji: '💡', kind: 'spend' },
  { id: 'health', name: 'Health', slot: 7, emoji: '💊', kind: 'spend' },
  { id: 'travel', name: 'Travel', slot: 8, emoji: '✈️', kind: 'spend' },
  { id: 'other', name: 'Other', slot: 0, emoji: '📦', kind: 'spend' },
  { id: 'income', name: 'Income', slot: 0, emoji: '💰', kind: 'income' },
  { id: 'savings', name: 'Savings', slot: 0, emoji: '🏦', kind: 'saving' },
  { id: 'transfer', name: 'Transfer', slot: 0, emoji: '🔄', kind: 'transfer' },
];
// These can be renamed but not deleted — the app relies on them.
export const CORE_CATEGORY_IDS = ['other', 'income', 'savings', 'transfer'];

// Starter keyword rules. You can edit or delete any of these in Settings.
// A keyword matches the start of a word in the description.
const STARTER = {
  food: ['SAFEWAY', 'SOBEYS', 'LOBLAWS', 'NO FRILLS', 'NOFRILLS', 'SUPERSTORE', 'REAL CDN SUPERSTORE', 'FOOD BASICS',
    'FRESHCO', 'FARM BOY', 'METRO', 'IGA', 'MAXI', 'PROVIGO', 'ZEHRS', 'FORTINOS', 'LONGO', 'SAVE ON FOODS',
    'T&T', 'WHOLE FOODS', 'COSTCO WHOLESALE', 'GROCERY', 'BAKERY', 'BUTCHER',
    'TIM HORTONS', 'TIMS', 'STARBUCKS', 'SECOND CUP', 'MCDONALD', 'SUBWAY', 'A&W', 'WENDY', 'BURGER KING',
    'HARVEY', 'DAIRY QUEEN', 'KFC', 'POPEYES', 'MARY BROWN', 'PIZZA', 'SHAWARMA', 'DOMINO', 'BOSTON PIZZA', 'EARLS',
    'CACTUS CLUB', 'MONTANA', 'KELSEY', 'SWISS CHALET', 'ST HUBERT', 'FRESHII', 'CHIPOTLE', 'TACO', 'SUSHI',
    'RAMEN', 'RESTAURANT', 'RESTO', 'CAFE', 'COFFEE', 'DINER', 'GRILL', 'BISTRO', 'BAR & GRILL',
    'SKIP THE DISHES', 'SKIPTHEDISHES', 'UBER EATS', 'UBEREATS', 'DOORDASH', 'LCBO', 'SAQ', 'BEER STORE',
    'LIQUOR', 'WINE', 'BREWING', '7 ELEVEN', 'CIRCLE K', 'COUCHE TARD'],
  transport: ['PETRO CANADA', 'COSTCO GAS', 'SHELL', 'ESSO', 'HUSKY', 'CHEVRON', 'PIONEER', 'ULTRAMAR',
    'IRVING', 'GAS BAR', 'CO OP GAS', 'FAS GAS', 'UBER TRIP', 'UBER', 'LYFT', 'TAXI', 'PRESTO', 'TTC', 'OC TRANSPO', 'GO TRANSIT', 'TRANSIT', 'COMPASS', 'PARKING', 'IMPARK', 'PARKLINK',
    'INDIGO PARK', 'HONK', 'GREEN P', 'PAYBYPHONE', 'CAR WASH', 'JIFFY LUBE', 'MR LUBE', 'KAL TIRE',
    'MIDAS', 'MEINEKE', 'TOLL', '407 ETR', 'COMMUNAUTO', 'EVO CAR', 'BIKE SHARE'],
  entertainment: ['CINEPLEX', 'LANDMARK CINEMA', 'IMAX', 'CINEMA', 'THEATRE', 'TICKETMASTER', 'LIVE NATION',
    'STUBHUB', 'STEAMGAMES', 'STEAM GAMES', 'STEAMPOWERED', 'PLAYSTATION', 'NINTENDO', 'XBOX', 'EPIC GAMES', 'BOWLING', 'GOLF', 'MUSEUM',
    'ZOO', 'GALLERY', 'CONCERT', 'ARCADE', 'ESCAPE', 'BOOKS', 'CHAPTERS', 'INDIGO'],
  subscriptions: ['NETFLIX', 'SPOTIFY', 'DISNEY PLUS', 'DISNEYPLUS', 'CRAVETV', 'CRAVE TV', 'PRIME VIDEO', 'AMAZON PRIME',
    'AMZN PRIME', 'APPLE COM BILL', 'ITUNES', 'YOUTUBE PREMIUM', 'YOUTUBEPREMIUM', 'GOOGLE STORAGE',
    'GOOGLE ONE', 'GOOGLE PLAY', 'MICROSOFT', 'XBOX GAME PASS', 'PATREON', 'AUDIBLE', 'KINDLE', 'DROPBOX',
    'ADOBE', 'OPENAI', 'CHATGPT', 'CLAUDE AI', 'ANTHROPIC', 'PARAMOUNT', 'APPLE TV', 'HBO', 'NYTIMES',
    'GLOBE AND MAIL', 'DUOLINGO', 'SIRIUSXM', 'ICLOUD', 'NORDVPN', 'EXPRESSVPN', 'CANVA', 'NOTION', 'ZOOM'],
  shopping: ['AMAZON', 'AMZN', 'WALMART', 'COSTCO', 'CANADIAN TIRE', 'CDN TIRE', 'BEST BUY', 'IKEA', 'WINNERS',
    'MARSHALLS', 'HOMESENSE', 'HOME DEPOT', 'RONA', 'LOWE S', 'DOLLARAMA', 'DOLLAR TREE', 'STAPLES',
    'SPORT CHEK', 'SPORTCHEK', 'MARK S', 'H&M', 'OLD NAVY', 'GAP', 'UNIQLO', 'LULULEMON', 'SEPHORA', 'SHEIN',
    'TEMU', 'ETSY', 'EBAY', 'APPLE STORE', 'SIMONS', 'HUDSON S BAY', 'THE BAY', 'GIANT TIGER', 'PET VALU',
    'PETSMART', 'MICHAELS', 'BED BATH', 'STRUCTUBE', 'THE BRICK', 'VISIONS', 'TOYS', 'ALIEXPRESS',
    'SHOPIFY', 'ZARA', 'ROOTS', 'GOLF TOWN', 'PAYPAL'],
  bills: ['ROGERS', 'BELL CANADA', 'BELL MOBILITY', 'BELL MTS', 'TELUS', 'FIDO', 'KOODO', 'VIRGIN PLUS',
    'VIRGIN MOBILE', 'FREEDOM MOBILE', 'PUBLIC MOBILE', 'CHATR', 'LUCKY MOBILE', 'SHAW CABLE', 'SHAW DIRECT', 'SHAW COMM', 'SHAW MOBILE', 'VIDEOTRON',
    'EASTLINK', 'SASKTEL', 'HYDRO', 'ENBRIDGE', 'FORTISBC', 'EPCOR', 'ENMAX', 'ATCO', 'UNION GAS',
    'INSURANCE', 'INTACT', 'BELAIR', 'AVIVA', 'WAWANESA', 'SQUARE ONE', 'MPI', 'ICBC', 'SGI', 'PROPERTY TAX',
    'CITY OF', 'UTILITIES', 'CONDO', 'PROPERTY MANAGEMENT', 'PROPERTIES', 'MORTGAGE',
    'MONTHLY ACCOUNT FEE', 'ACCOUNT FEE', 'MONTHLY FEE', 'SERVICE CHARGE', 'ANNUAL FEE', 'NSF', 'OVERDRAFT',
    'PURCHASE INTEREST', 'INTEREST CHARGE', 'CASH ADVANCE INTEREST'],
  health: ['SHOPPERS DRUG', 'SHOPPERS', 'PHARMACY', 'PHARMA', 'REXALL', 'LONDON DRUGS', 'JEAN COUTU', 'PHARMAPRIX',
    'GUARDIAN', 'DRUG MART', 'DENTAL', 'DENTIST', 'DENTURE', 'CLINIC', 'OPTOMETR', 'OPTICAL', 'PHYSIO',
    'MASSAGE', 'CHIRO', 'GOODLIFE', 'PLANET FITNESS', 'ANYTIME FITNESS', 'FIT4LESS', 'YMCA', 'LIFELABS',
    'DYNACARE', 'HOSPITAL', 'MEDICAL', 'HEALTH', 'VETERINARY'],
  travel: ['AIR CANADA', 'WESTJET', 'FLAIR AIR', 'PORTER AIR', 'SWOOP', 'AIRLINE', 'AIRBNB', 'EXPEDIA', 'BOOKING COM',
    'HOTELS COM', 'HOTEL', 'MARRIOTT', 'HILTON', 'BEST WESTERN', 'HOLIDAY INN', 'SUPER 8', 'MOTEL', 'RESORT', 'VIA RAIL', 'AIRPORT', 'ENTERPRISE RENT', 'AVIS', 'HERTZ', 'BUDGET RENT', 'NATIONAL CAR',
    'DUTY FREE', 'TRIVAGO', 'SKYSCANNER', 'GREYHOUND', 'RIDER EXPRESS', 'FERRIES'],
};
// Income keywords only apply to money coming in
const STARTER_INCOME = ['PAYROLL', 'PAY DEP', 'DIRECT DEP', 'SALARY', 'PAYCHEQUE', 'GST', 'HST', 'CANADA FED',
  'CANADA PRO', 'CCB', 'CPP', 'OAS', 'EI CANADA', 'TAX REFUND', 'INTEREST', 'INT PAID', 'DIVIDEND', 'CASHBACK',
  'CASH BACK REWARD', 'REWARD'];
// These keywords mean money out (fees and interest you pay)
const OUT_ONLY = new Set(['PURCHASE INTEREST', 'INTEREST CHARGE', 'CASH ADVANCE INTEREST', 'MONTHLY ACCOUNT FEE',
  'ACCOUNT FEE', 'MONTHLY FEE', 'SERVICE CHARGE', 'ANNUAL FEE', 'NSF', 'OVERDRAFT']);

export function starterRules() {
  const rules = [];
  const seen = new Set();
  for (const [category, words] of Object.entries(STARTER)) {
    for (const keyword of words) {
      if (seen.has(normText(keyword))) continue; // skip spelling variants of the same keyword
      seen.add(normText(keyword));
      rules.push({ id: 's:' + keyword, keyword, category, sign: OUT_ONLY.has(keyword) ? 'out' : 'any', starter: true });
    }
  }
  for (const keyword of STARTER_INCOME) rules.push({ id: 's:in:' + keyword, keyword, category: 'income', sign: 'in', starter: true });
  return rules;
}

// Prepare rules for fast matching. Your own rules always win over starter
// rules; within each group, longer keywords win ("UBER EATS" before "UBER").
export function makeMatcher(rules, categoryIds) {
  const prep = rules
    .filter((r) => categoryIds.has(r.category))
    .map((r) => ({ ...r, norm: normText(r.keyword) }))
    .filter((r) => r.norm);
  const byLength = (a, b) => b.norm.length - a.norm.length;
  const user = prep.filter((r) => !r.starter).sort(byLength);
  const starter = prep.filter((r) => r.starter).sort(byLength);
  const fits = (r, amount) => (r.sign === 'in' ? amount > 0 : r.sign === 'out' ? amount < 0 : true);
  const find = (list) => (normDesc, amount) => list.find((r) => fits(r, amount) && keywordMatches(normDesc, r.norm)) || null;
  return { user: find(user), starter: find(starter) };
}

/* ------------------------------------------------------------------
   Transfers and card payments — left out of spending so nothing counts twice
   ------------------------------------------------------------------ */
// Interac e-Transfers to or from other people count as spending/income by default.
export const E_TRANSFER = /\b(E TFR|ETFR|E TRANSFER|ETRANSFER|INTERAC E|VIREMENT INTERAC)\b/;
// Chequing side of paying your card: "TD VISA PREAUTH PYMT", "PAYMENT TO MASTERCARD"
const CARD_PAYMENT_OUT = /\b(VISA|MASTERCARD|MC|AMEX|CREDIT CARD)\b.*\b(PAYMENT|PYMT|PMT|PREAUTH|PAIEMENT|BPY)\b|\b(PAYMENT|PYMT|PMT|PREAUTH)\b.*\b(VISA|MASTERCARD|AMEX|CREDIT CARD)\b|\bTFR TO C ?C\b/;
// Card side of paying your card: "PAYMENT - THANK YOU"
const CARD_PAYMENT_IN = /\b(PAYMENT|PYMT|PMT|PAIEMENT|THANK YOU|MERCI)\b/;
// Moving money between your own accounts: "TFR-TO 1234567", "TRANSFER FROM SAVINGS"
const OWN_TRANSFER = /\b(TFR|XFER|TRSF|TRANSFER|TRANSFERT|VIREMENT)\b/;

export function looksLikeTransfer(normDesc, amount, accountType) {
  if (E_TRANSFER.test(normDesc)) return false;
  if (accountType === 'credit' && amount > 0 && CARD_PAYMENT_IN.test(normDesc)) return true;
  if (accountType !== 'credit' && amount < 0 && CARD_PAYMENT_OUT.test(normDesc)) return true;
  return OWN_TRANSFER.test(normDesc);
}

// Words that say a transfer went to (or came from) savings: "TRANSFER TO SAVINGS", "TFR-TO TFSA"
export const SAVINGS_WORDS = /\b(TFSA|CELI|SAVINGS|EPARGNE)\b/;

/* ------------------------------------------------------------------
   Sorting one transaction. Order of checks:
     1. your manual choice (never changed automatically)
     2. your own rules
     3. transfer / card payment detection
     4. starter rules
     5. otherwise: on a savings account = Savings (money put in or taken out);
        money in on a bank account = Income; everything else = Other
   ------------------------------------------------------------------ */
export function categorizeOne(t, ctx) {
  if (t.categorySource === 'manual') return { category: t.category, source: 'manual' };
  const nd = normText(t.memo ? `${t.desc} ${t.memo}` : t.desc); // OFX files can add a memo line
  const type = ctx.accounts.get(t.account)?.type || 'chequing';
  let r = ctx.matcher.user(nd, t.amount);
  if (r) return { category: r.category, source: 'rule' };
  if (looksLikeTransfer(nd, t.amount, type)) return { category: 'transfer', source: 'transfer' };
  r = ctx.matcher.starter(nd, t.amount);
  if (r) return { category: r.category, source: 'starter' };
  if (type === 'savings' && ctx.cats.has('savings')) return { category: 'savings', source: 'default' };
  return { category: t.amount > 0 && type !== 'credit' ? 'income' : 'other', source: 'default' };
}
