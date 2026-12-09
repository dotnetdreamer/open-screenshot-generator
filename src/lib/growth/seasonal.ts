// Seasonal keyword ideas: the searches that come back every year around an
// event (Christmas, Black Friday, back to school, Ramadan), in the countries
// that keep it and in the language shoppers there search in.
//
// Each event's dates are worked out per year and per country: fixed days
// (Christmas), days counted from Easter (Carnival, Mothering Sunday, the
// German Vatertag), the nth weekday of a month (Thanksgiving, most Mother's
// and Father's Days), and date tables for the events that follow the moon or
// another calendar (Lunar New Year, Ramadan, Diwali, Hanukkah) through 2030.
// Ramadan's dates depend on the moon being seen, so they can be a day out and
// say "about". An event is offered from SEASONAL_LEAD_DAYS before it starts
// until it ends: keywords need a new version, and App Review takes days.
//
// Keywords are in English, Spanish, German, French, Portuguese and Italian
// (plus Arabic for Ramadan and Mother's Day in the Arab world), with
// regional wording where it differs ("vuelta al cole" in Spain, "regreso a
// clases" in Mexico). A country gets an event's keywords in its main store
// language only (listingLanguageFor), so Germany never gets Italian ones.

import { addDays, daysBetween, formatDay, parseDay } from './dates';
import { normalizeTerm } from './keywords';
import { listingLanguageFor } from './territories';
import type { DayString } from './types';

/** An event's keywords show from this many days before it starts until it ends. */
export const SEASONAL_LEAD_DAYS = 21;

type KeywordKey = 'en' | 'en-US' | 'en-GB' | 'en-AU' | 'es' | 'es-ES' | 'es-MX' | 'de' | 'fr' | 'pt' | 'pt-BR' | 'pt-PT' | 'it' | 'ar';
type Keywords = Partial<Record<KeywordKey, string[]>>;

/** How an event's main day falls in a year. Months are 1 to 12, weekdays 0 (Sunday) to 6. */
type DayRule =
  | { kind: 'fixed'; month: number; day: number }
  /** The nth weekday of a month; -1 is the last. */
  | { kind: 'nth'; month: number; weekday: number; n: number }
  /** Days from Western Easter Sunday. */
  | { kind: 'easter'; offset: number }
  /** By year, for events that follow another calendar. */
  | { kind: 'table'; days: Record<number, DayString> }
  /** France: the last Sunday of May, or the first of June when that Sunday is Pentecost. */
  | { kind: 'french-mothers-day' }
  /** Days from the fourth Thursday of November, US Thanksgiving. */
  | { kind: 'us-thanksgiving'; offset: number };

/** When people search for an event: around its main day, over fixed months, or listed by date. */
type When =
  | { day: DayRule; before: number; after: number }
  /** `MM-DD` to `MM-DD`, into the next year when `to` comes first. */
  | { from: string; to: string }
  /** Listed spans: `from` is the first day, `to` the main day it ends on. Searched `before` days ahead. */
  | { spans: Array<{ from: DayString; to: DayString }>; before: number; after: number };

interface Group {
  countries: string[] | '*';
  when: When;
  /** Wording for these countries only, over the event's own. */
  keywords?: Keywords;
}

interface SeasonalEvent {
  id: string;
  /** As the screen names it. */
  name: string;
  groups: Group[];
  keywords: Keywords;
  /** The dates come from moon sightings or estimates and can be a day out. */
  approximate?: boolean;
}

const WEST_EUROPE = ['DE', 'AT', 'CH', 'LU', 'BE', 'NL', 'FR', 'ES', 'PT', 'IT', 'MT'];
const LATIN_AMERICA = ['MX', 'AR', 'CL', 'CO', 'PE', 'VE', 'EC', 'BO', 'PY', 'UY', 'CR', 'GT', 'HN', 'NI', 'PA', 'SV', 'DO'];
const ENGLISH_WEST = ['US', 'CA', 'GB', 'IE', 'AU', 'NZ'];
const CHRISTMAS_COUNTRIES = [
  ...ENGLISH_WEST,
  ...WEST_EUROPE,
  ...LATIN_AMERICA,
  'BR', 'ZA', 'NG', 'KE', 'GH', 'UG', 'TZ', 'ZM', 'ZW', 'PH', 'SG', 'IN', 'AO', 'MZ', 'CV', 'JM', 'TT', 'BS', 'BB',
];
const RAMADAN_COUNTRIES = [
  'SA', 'AE', 'EG', 'KW', 'QA', 'BH', 'OM', 'JO', 'IQ', 'LB', 'LY', 'YE', 'MR', 'MA', 'DZ', 'TN', 'SN', 'ML', 'NE', 'TD', 'GM',
  'PK', 'NG', 'MV', 'BN', 'ID', 'MY', 'TR', 'AZ', 'KZ', 'KG', 'TJ', 'TM', 'UZ', 'AF', 'GB', 'FR', 'DE', 'BE', 'NL', 'US', 'CA',
];

const EVENTS: SeasonalEvent[] = [
  {
    id: 'new-year',
    name: 'New Year',
    groups: [{ countries: '*', when: { day: { kind: 'fixed', month: 1, day: 1 }, before: 6, after: 6 } }],
    keywords: {
      en: ['new year', 'happy new year', 'new year resolutions', 'new year countdown', 'calendar {year}', 'planner {year}'],
      es: ['año nuevo', 'feliz año nuevo', 'propósitos de año nuevo', 'cuenta regresiva', 'calendario {year}', 'agenda {year}'],
      'es-ES': ['año nuevo', 'nochevieja', 'feliz año nuevo', 'propósitos de año nuevo', 'calendario {year}', 'agenda {year}'],
      de: ['silvester', 'neujahr', 'frohes neues jahr', 'neujahrsvorsätze', 'kalender {year}', 'planer {year}'],
      fr: ['nouvel an', 'bonne année', 'bonnes résolutions', 'compte à rebours', 'calendrier {year}', 'agenda {year}'],
      pt: ['ano novo', 'feliz ano novo', 'réveillon', 'metas para o ano novo', 'calendário {year}', 'agenda {year}'],
      'pt-PT': ['ano novo', 'feliz ano novo', 'passagem de ano', 'resoluções de ano novo', 'calendário {year}', 'agenda {year}'],
      it: ['capodanno', 'buon anno', "propositi per l'anno nuovo", 'conto alla rovescia', 'calendario {year}', 'agenda {year}'],
    },
  },
  {
    id: 'lunar-new-year',
    name: 'Lunar New Year',
    groups: [
      {
        countries: ['SG', 'PH', 'US', 'CA', 'GB', 'AU', 'NZ', 'FR'],
        when: {
          day: {
            kind: 'table',
            days: { 2025: '2025-01-29', 2026: '2026-02-17', 2027: '2027-02-06', 2028: '2028-01-26', 2029: '2029-02-13', 2030: '2030-02-03' },
          },
          before: 14,
          after: 7,
        },
      },
    ],
    keywords: {
      en: ['lunar new year', 'chinese new year', 'year of the {animal}', 'red envelope'],
      fr: ['nouvel an chinois', 'nouvel an lunaire'],
    },
  },
  {
    id: 'valentines-day',
    name: "Valentine's Day",
    groups: [
      {
        // Colombia keeps its own day of love in September, and Brazil its Dia dos Namorados in June.
        countries: [
          ...ENGLISH_WEST, 'ZA', 'IN', 'PK', 'PH', 'SG', 'NG', 'KE', 'DE', 'AT', 'CH', 'LU', 'BE', 'FR', 'ES', 'PT', 'IT', 'MT',
          ...LATIN_AMERICA.filter((code) => code !== 'CO'),
        ],
        when: { day: { kind: 'fixed', month: 2, day: 14 }, before: 13, after: 0 },
      },
    ],
    keywords: {
      en: ["valentine's day", 'valentines day', 'valentine cards', 'love quotes', 'love messages'],
      es: ['san valentín', 'día de san valentín', 'frases de amor', 'mensajes de amor'],
      'es-MX': ['san valentín', 'día del amor y la amistad', 'frases de amor', 'mensajes de amor'],
      de: ['valentinstag', 'liebessprüche', 'valentinstag geschenke', 'liebesbotschaften'],
      fr: ['saint valentin', "messages d'amour", 'carte saint valentin', 'cadeau saint valentin'],
      pt: ['dia dos namorados', 'são valentim', 'frases de amor', 'mensagens de amor'],
      it: ['san valentino', "frasi d'amore", 'auguri san valentino', 'regali san valentino'],
    },
  },
  {
    id: 'carnival',
    name: 'Carnival',
    groups: [
      {
        countries: ['BR', 'PT', 'ES', 'IT', 'DE', 'AT', 'CH', 'LU', 'BE', 'FR', 'MX', 'AR', 'UY', 'BO', 'CO', 'US'],
        // Up to Shrove Tuesday, 47 days before Easter.
        when: { day: { kind: 'easter', offset: -47 }, before: 12, after: 0 },
      },
    ],
    keywords: {
      en: ['mardi gras', 'mardi gras parade', 'king cake'],
      es: ['carnaval', 'disfraces de carnaval', 'comparsas'],
      de: ['karneval', 'fasching', 'faschingskostüme', 'rosenmontag'],
      fr: ['carnaval', 'mardi gras', 'déguisement'],
      pt: ['carnaval', 'fantasia de carnaval', 'marchinhas de carnaval', 'blocos de carnaval'],
      'pt-PT': ['carnaval', 'fantasias de carnaval', 'desfile de carnaval'],
      it: ['carnevale', 'maschere di carnevale', 'costumi di carnevale'],
    },
  },
  {
    id: 'ramadan',
    name: 'Ramadan',
    approximate: true,
    groups: [
      {
        countries: RAMADAN_COUNTRIES,
        // The first day of fasting to Eid al-Fitr, estimated; each can move a day with the moon.
        when: {
          spans: [
            { from: '2025-03-01', to: '2025-03-30' },
            { from: '2026-02-18', to: '2026-03-20' },
            { from: '2027-02-08', to: '2027-03-10' },
            { from: '2028-01-28', to: '2028-02-27' },
            { from: '2029-01-16', to: '2029-02-15' },
            { from: '2030-01-06', to: '2030-02-05' },
            { from: '2030-12-26', to: '2031-01-25' },
          ],
          before: 7,
          after: 2,
        },
      },
    ],
    keywords: {
      en: ['ramadan', 'ramadan calendar', 'prayer times', 'quran', 'iftar', 'suhoor', 'eid mubarak'],
      ar: ['رمضان', 'إمساكية رمضان', 'مواقيت الصلاة', 'القرآن الكريم', 'عيد الفطر'],
      fr: ['ramadan', 'calendrier ramadan', 'horaires de prière', 'coran', 'aïd'],
      de: ['ramadan', 'ramadan kalender', 'gebetszeiten', 'koran'],
    },
  },
  {
    id: 'easter',
    name: 'Easter',
    groups: [{ countries: [...ENGLISH_WEST, ...WEST_EUROPE, ...LATIN_AMERICA, 'BR', 'ZA', 'PH'], when: { day: { kind: 'easter', offset: 0 }, before: 14, after: 1 } }],
    keywords: {
      en: ['easter', 'easter eggs', 'easter egg hunt', 'easter bunny', 'happy easter'],
      es: ['semana santa', 'pascua', 'huevos de pascua', 'felices pascuas'],
      de: ['ostern', 'ostereier', 'osterhase', 'frohe ostern', 'ostergrüße'],
      fr: ['pâques', 'œufs de pâques', 'chasse aux œufs', 'joyeuses pâques'],
      pt: ['páscoa', 'ovos de páscoa', 'coelho da páscoa', 'feliz páscoa'],
      it: ['pasqua', 'uova di pasqua', 'auguri di buona pasqua', 'pasquetta'],
    },
  },
  {
    id: 'mothers-day',
    name: "Mother's Day",
    groups: [
      {
        countries: ['US', 'CA', 'AU', 'NZ', 'ZA', 'IN', 'PK', 'PH', 'SG', 'KE', 'DE', 'AT', 'CH', 'IT', 'BE', 'NL', 'BR', 'CO', 'CL', 'PE', 'EC', 'VE', 'UY'],
        when: { day: { kind: 'nth', month: 5, weekday: 0, n: 2 }, before: 10, after: 0 },
      },
      {
        // Mothering Sunday, three weeks before Easter.
        countries: ['GB', 'IE'],
        when: { day: { kind: 'easter', offset: -21 }, before: 10, after: 0 },
        keywords: { 'en-GB': ["mother's day", 'mothering sunday', 'gifts for mum', "mother's day cards"] },
      },
      { countries: ['FR'], when: { day: { kind: 'french-mothers-day' }, before: 10, after: 0 } },
      { countries: ['ES', 'PT'], when: { day: { kind: 'nth', month: 5, weekday: 0, n: 1 }, before: 10, after: 0 } },
      { countries: ['MX', 'SV', 'GT'], when: { day: { kind: 'fixed', month: 5, day: 10 }, before: 10, after: 0 } },
      { countries: ['AR'], when: { day: { kind: 'nth', month: 10, weekday: 0, n: 3 }, before: 10, after: 0 } },
      { countries: ['EG', 'JO', 'LB', 'AE', 'QA', 'KW', 'BH', 'OM', 'SA', 'IQ'], when: { day: { kind: 'fixed', month: 3, day: 21 }, before: 10, after: 0 } },
    ],
    keywords: {
      en: ["mother's day", "mother's day cards", 'gifts for mom', "mother's day quotes"],
      'en-GB': ["mother's day", 'gifts for mum', "mother's day cards"],
      'en-AU': ["mother's day", 'gifts for mum', "mother's day cards"],
      es: ['día de la madre', 'regalos para mamá', 'frases para mamá', 'tarjetas día de la madre'],
      de: ['muttertag', 'muttertagsgeschenke', 'muttertagssprüche', 'muttertagskarte'],
      fr: ['fête des mères', 'cadeau fête des mères', 'carte fête des mères', 'poème fête des mères'],
      pt: ['dia das mães', 'presente dia das mães', 'mensagem dia das mães', 'frases dia das mães'],
      'pt-PT': ['dia da mãe', 'prenda dia da mãe', 'mensagem dia da mãe'],
      it: ['festa della mamma', 'frasi festa della mamma', 'regali festa della mamma'],
      ar: ['عيد الأم', 'هدايا عيد الأم', 'تهنئة عيد الأم'],
    },
  },
  {
    id: 'fathers-day',
    name: "Father's Day",
    groups: [
      {
        countries: ['US', 'CA', 'GB', 'IE', 'FR', 'NL', 'MX', 'AR', 'CL', 'CO', 'PE', 'VE', 'EC', 'CR', 'PA', 'IN', 'PK', 'PH', 'SG', 'ZA', 'KE', 'MT'],
        when: { day: { kind: 'nth', month: 6, weekday: 0, n: 3 }, before: 10, after: 0 },
      },
      // Germany keeps it on Ascension Day, 39 days after Easter.
      { countries: ['DE'], when: { day: { kind: 'easter', offset: 39 }, before: 10, after: 0 } },
      { countries: ['AT', 'BE'], when: { day: { kind: 'nth', month: 6, weekday: 0, n: 2 }, before: 10, after: 0 } },
      { countries: ['CH'], when: { day: { kind: 'nth', month: 6, weekday: 0, n: 1 }, before: 10, after: 0 } },
      // Saint Joseph's day.
      { countries: ['ES', 'IT', 'PT'], when: { day: { kind: 'fixed', month: 3, day: 19 }, before: 10, after: 0 } },
      { countries: ['BR'], when: { day: { kind: 'nth', month: 8, weekday: 0, n: 2 }, before: 10, after: 0 } },
      { countries: ['AU', 'NZ'], when: { day: { kind: 'nth', month: 9, weekday: 0, n: 1 }, before: 10, after: 0 } },
    ],
    keywords: {
      en: ["father's day", "father's day cards", 'gifts for dad', "father's day quotes"],
      es: ['día del padre', 'regalos para papá', 'frases para papá'],
      de: ['vatertag', 'vatertagsgeschenke', 'vatertagssprüche'],
      fr: ['fête des pères', 'cadeau fête des pères', 'carte fête des pères'],
      pt: ['dia dos pais', 'presente dia dos pais', 'mensagem dia dos pais'],
      'pt-PT': ['dia do pai', 'prenda dia do pai', 'mensagem dia do pai'],
      it: ['festa del papà', 'frasi festa del papà', 'regali festa del papà'],
    },
  },
  {
    id: 'dia-dos-namorados',
    name: 'Dia dos Namorados',
    groups: [{ countries: ['BR'], when: { day: { kind: 'fixed', month: 6, day: 12 }, before: 11, after: 0 } }],
    keywords: { pt: ['dia dos namorados', 'presente dia dos namorados', 'frases de amor', 'mensagem para namorado'] },
  },
  {
    id: 'summer-holidays',
    name: 'Summer holidays',
    groups: [
      { countries: [...ENGLISH_WEST.filter((code) => code !== 'AU' && code !== 'NZ'), ...WEST_EUROPE, 'MX'], when: { from: '06-15', to: '08-31' } },
      { countries: ['AU', 'NZ', 'BR', 'AR', 'CL', 'UY', 'PY', 'ZA'], when: { from: '12-15', to: '02-28' } },
    ],
    keywords: {
      en: ['summer vacation', 'travel', 'beach', 'road trip', 'summer games'],
      'en-GB': ['summer holidays', 'travel', 'beach', 'road trip'],
      'en-AU': ['summer holidays', 'travel', 'beach', 'road trip'],
      es: ['verano', 'vacaciones', 'playa', 'viajes'],
      de: ['sommer', 'urlaub', 'sommerferien', 'reisen', 'strand'],
      fr: ['été', 'vacances', "vacances d'été", 'plage', 'voyage'],
      pt: ['verão', 'férias', 'praia', 'viagem'],
      it: ['estate', 'vacanze', 'vacanze estive', 'spiaggia', 'viaggi'],
    },
  },
  {
    id: 'world-cup-2026',
    name: 'World Cup 2026',
    groups: [{ countries: '*', when: { spans: [{ from: '2026-06-11', to: '2026-07-19' }], before: 14, after: 0 } }],
    keywords: {
      en: ['world cup', 'world cup 2026', 'football scores', 'live scores'],
      'en-US': ['world cup', 'world cup 2026', 'soccer scores', 'live scores'],
      es: ['mundial', 'mundial 2026', 'copa del mundo', 'resultados de fútbol'],
      de: ['wm', 'wm 2026', 'fußball wm', 'wm spielplan'],
      fr: ['coupe du monde', 'coupe du monde 2026', 'mondial 2026', 'résultats foot'],
      pt: ['copa do mundo', 'copa 2026', 'futebol ao vivo', 'tabela da copa'],
      'pt-PT': ['mundial', 'mundial 2026', 'futebol', 'resultados futebol'],
      it: ['mondiali', 'mondiali 2026', 'risultati calcio', 'calcio live'],
      ar: ['كأس العالم', 'كأس العالم 2026'],
    },
  },
  {
    id: 'back-to-school',
    name: 'Back to school',
    groups: [
      { countries: ['US', 'CA'], when: { from: '08-01', to: '09-10' } },
      { countries: ['GB', 'IE'], when: { from: '08-20', to: '09-10' }, keywords: { 'en-GB': ['back to school', 'school timetable', 'homework', 'school uniform'] } },
      { countries: ['AU', 'NZ'], when: { from: '01-20', to: '02-10' }, keywords: { 'en-AU': ['back to school', 'school timetable', 'homework planner'] } },
      { countries: ['FR', 'BE', 'LU'], when: { from: '08-20', to: '09-10' } },
      { countries: ['DE', 'AT', 'CH'], when: { from: '08-01', to: '09-20' } },
      { countries: ['ES'], when: { from: '09-01', to: '09-20' } },
      { countries: ['IT'], when: { from: '09-01', to: '09-20' } },
      { countries: ['PT'], when: { from: '09-01', to: '09-20' } },
      { countries: ['BR'], when: { from: '01-20', to: '02-15' } },
      { countries: ['MX'], when: { from: '08-15', to: '09-05' } },
      { countries: ['AR', 'CL', 'UY', 'PY'], when: { from: '02-20', to: '03-10' }, keywords: { es: ['vuelta a clases', 'horario escolar', 'útiles escolares'] } },
    ],
    keywords: {
      en: ['back to school', 'school planner', 'class schedule', 'homework planner', 'school supplies'],
      'es-ES': ['vuelta al cole', 'horario escolar', 'material escolar', 'agenda escolar'],
      es: ['regreso a clases', 'horario escolar', 'útiles escolares', 'tareas'],
      de: ['schulanfang', 'stundenplan', 'hausaufgaben', 'einschulung', 'schulsachen'],
      fr: ['rentrée scolaire', 'emploi du temps', 'agenda scolaire', 'fournitures scolaires', 'devoirs'],
      pt: ['volta às aulas', 'horário escolar', 'material escolar', 'agenda escolar'],
      'pt-PT': ['regresso às aulas', 'horário escolar', 'material escolar'],
      it: ['ritorno a scuola', 'orario scolastico', 'diario scolastico', 'compiti', 'materiale scolastico'],
    },
  },
  {
    id: 'tax-season',
    name: 'Tax season',
    groups: [
      { countries: ['US'], when: { from: '01-20', to: '04-15' } },
      { countries: ['CA'], when: { from: '02-20', to: '04-30' }, keywords: { en: ['tax return', 'income tax', 'tax refund', 'tax calculator'] } },
      { countries: ['GB'], when: { from: '01-01', to: '01-31' }, keywords: { 'en-GB': ['self assessment', 'tax return', 'tax calculator'] } },
      { countries: ['AU'], when: { from: '07-01', to: '10-31' }, keywords: { 'en-AU': ['tax return', 'tax refund', 'tax calculator'] } },
      { countries: ['IN'], when: { from: '06-15', to: '07-31' }, keywords: { en: ['income tax return', 'itr', 'tax calculator'] } },
      { countries: ['DE'], when: { from: '03-01', to: '07-31' } },
      { countries: ['AT'], when: { from: '03-01', to: '06-30' }, keywords: { de: ['arbeitnehmerveranlagung', 'steuerausgleich', 'steuererklärung'] } },
      { countries: ['FR'], when: { from: '04-10', to: '06-10' } },
      { countries: ['ES'], when: { from: '04-01', to: '06-30' } },
      { countries: ['IT'], when: { from: '04-20', to: '09-30' } },
      { countries: ['BR'], when: { from: '03-15', to: '05-31' } },
      { countries: ['PT'], when: { from: '04-01', to: '06-30' } },
      { countries: ['MX'], when: { from: '04-01', to: '04-30' } },
    ],
    keywords: {
      en: ['tax return', 'taxes', 'tax refund', 'tax calculator', 'file taxes'],
      de: ['steuererklärung', 'steuern', 'lohnsteuer', 'steuer app'],
      fr: ['impôts', "déclaration d'impôts", 'impôt sur le revenu', 'simulateur impôts'],
      'es-ES': ['declaración de la renta', 'renta', 'hacienda', 'borrador renta'],
      'es-MX': ['declaración anual', 'impuestos', 'sat'],
      it: ['dichiarazione dei redditi', '730', 'modello 730', 'tasse'],
      pt: ['imposto de renda', 'declaração de imposto de renda', 'restituição', 'irpf'],
      'pt-PT': ['irs', 'declaração de irs', 'reembolso irs'],
    },
  },
  {
    id: 'halloween',
    name: 'Halloween',
    groups: [
      {
        countries: [...ENGLISH_WEST, 'ZA', 'PH', 'SG', 'DE', 'AT', 'CH', 'NL', 'BE', 'LU', 'FR', 'ES', 'IT', 'PT', 'MX', 'AR', 'CL', 'CO', 'PE', 'EC', 'BR'],
        when: { day: { kind: 'fixed', month: 10, day: 31 }, before: 30, after: 0 },
      },
    ],
    keywords: {
      en: ['halloween', 'halloween costumes', 'halloween games', 'pumpkin carving', 'spooky'],
      es: ['halloween', 'disfraces de halloween', 'maquillaje de halloween', 'calabaza'],
      de: ['halloween', 'halloween kostüm', 'kürbis schnitzen', 'gruselig'],
      fr: ['halloween', 'déguisement halloween', 'maquillage halloween', 'citrouille'],
      pt: ['halloween', 'fantasia de halloween', 'dia das bruxas', 'abóbora'],
      it: ['halloween', 'costumi halloween', 'trucco halloween', 'zucca'],
    },
  },
  {
    id: 'day-of-the-dead',
    name: 'Día de Muertos',
    groups: [{ countries: ['MX'], when: { day: { kind: 'fixed', month: 11, day: 2 }, before: 13, after: 0 } }],
    keywords: { es: ['día de muertos', 'ofrenda', 'catrina', 'calaveritas'] },
  },
  {
    id: 'diwali',
    name: 'Diwali',
    groups: [
      {
        countries: ['IN', 'NP', 'SG', 'MU', 'FJ', 'TT', 'GY', 'GB', 'US', 'CA', 'AU', 'NZ', 'ZA', 'KE'],
        when: {
          day: {
            kind: 'table',
            days: { 2025: '2025-10-20', 2026: '2026-11-08', 2027: '2027-10-29', 2028: '2028-10-17', 2029: '2029-11-05', 2030: '2030-10-26' },
          },
          before: 10,
          after: 2,
        },
      },
    ],
    keywords: { en: ['diwali', 'happy diwali', 'diwali wishes', 'rangoli', 'diwali greetings', 'deepavali'] },
  },
  {
    id: 'thanksgiving',
    name: 'Thanksgiving',
    groups: [
      { countries: ['US'], when: { day: { kind: 'us-thanksgiving', offset: 0 }, before: 10, after: 0 } },
      // Canada: the second Monday of October.
      { countries: ['CA'], when: { day: { kind: 'nth', month: 10, weekday: 1, n: 2 }, before: 10, after: 0 } },
    ],
    keywords: { en: ['thanksgiving', 'happy thanksgiving', 'thanksgiving recipes', 'turkey recipes', 'thanksgiving games'] },
  },
  {
    id: 'black-friday',
    name: 'Black Friday',
    groups: [
      {
        countries: [...ENGLISH_WEST, ...WEST_EUROPE.filter((code) => code !== 'MT'), 'BR', 'MX', 'AR', 'CL', 'CO', 'PE', 'IN', 'ZA', 'SG', 'PH'],
        // The Friday after US Thanksgiving, through Cyber Monday.
        when: { day: { kind: 'us-thanksgiving', offset: 1 }, before: 6, after: 3 },
      },
    ],
    keywords: {
      en: ['black friday', 'black friday deals', 'cyber monday', 'deals', 'discount codes'],
      es: ['black friday', 'ofertas black friday', 'cyber monday', 'descuentos', 'cupones'],
      de: ['black friday', 'black friday angebote', 'cyber monday', 'rabattcodes', 'gutscheine'],
      fr: ['black friday', 'promos black friday', 'cyber monday', 'bons plans', 'codes promo'],
      pt: ['black friday', 'ofertas black friday', 'cyber monday', 'cupom de desconto', 'promoções'],
      'pt-PT': ['black friday', 'promoções black friday', 'cyber monday', 'descontos'],
      it: ['black friday', 'offerte black friday', 'cyber monday', 'codici sconto', 'sconti'],
    },
  },
  {
    id: 'hanukkah',
    name: 'Hanukkah',
    groups: [
      {
        countries: ['US', 'CA', 'GB', 'AU'],
        when: {
          spans: [
            { from: '2025-12-14', to: '2025-12-22' },
            { from: '2026-12-04', to: '2026-12-12' },
            { from: '2027-12-24', to: '2028-01-01' },
            { from: '2028-12-12', to: '2028-12-20' },
            { from: '2029-12-01', to: '2029-12-09' },
            { from: '2030-12-20', to: '2030-12-28' },
          ],
          before: 7,
          after: 0,
        },
      },
    ],
    keywords: { en: ['hanukkah', 'chanukah', 'menorah', 'dreidel', 'happy hanukkah'] },
  },
  {
    id: 'christmas',
    name: 'Christmas',
    groups: [{ countries: CHRISTMAS_COUNTRIES, when: { day: { kind: 'fixed', month: 12, day: 25 }, before: 24, after: 1 } }],
    keywords: {
      en: ['christmas', 'christmas music', 'christmas games', 'christmas wallpaper', 'advent calendar', 'christmas countdown', 'santa'],
      es: ['navidad', 'villancicos', 'fondos de navidad', 'calendario de adviento', 'tarjetas de navidad', 'juegos de navidad'],
      'es-ES': ['navidad', 'villancicos', 'papá noel', 'calendario de adviento', 'felicitaciones de navidad', 'juegos de navidad'],
      de: ['weihnachten', 'adventskalender', 'weihnachtslieder', 'weihnachtsgeschenke', 'weihnachtsmann'],
      fr: ['noël', "calendrier de l'avent", 'chants de noël', "fond d'écran noël", 'père noël'],
      pt: ['natal', 'papai noel', 'músicas de natal', 'mensagens de natal', 'calendário do advento'],
      'pt-PT': ['natal', 'pai natal', 'músicas de natal', 'calendário do advento'],
      it: ['natale', "calendario dell'avvento", 'canzoni di natale', 'babbo natale', 'auguri di natale'],
    },
  },
];

// --- dates -----------------------------------------------------------------------------

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function dayString(year: number, month: number, day: number): DayString {
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Western Easter Sunday, by the anonymous Gregorian algorithm. */
export function easterSunday(year: number): DayString {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return dayString(year, month, day);
}

/** The nth `weekday` (0 is Sunday) of a month, 1 to 12; `n` of -1 is the last one. */
export function nthWeekday(year: number, month: number, weekday: number, n: number): DayString {
  if (n < 0) {
    const last = new Date(Date.UTC(year, month, 0));
    const back = (last.getUTCDay() - weekday + 7) % 7;
    return dayString(year, month, last.getUTCDate() - back);
  }
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const day = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  return dayString(year, month, day);
}

function dayOfRule(rule: DayRule, year: number): DayString | null {
  switch (rule.kind) {
    case 'fixed':
      return dayString(year, rule.month, rule.day);
    case 'nth':
      return nthWeekday(year, rule.month, rule.weekday, rule.n);
    case 'easter':
      return addDays(easterSunday(year), rule.offset);
    case 'table':
      return rule.days[year] ?? null;
    case 'french-mothers-day': {
      const lastSunday = nthWeekday(year, 5, 0, -1);
      // Pentecost is 49 days after Easter; on that Sunday the day moves to the first Sunday of June.
      return lastSunday === addDays(easterSunday(year), 49) ? nthWeekday(year, 6, 0, 1) : lastSunday;
    }
    case 'us-thanksgiving':
      return addDays(nthWeekday(year, 11, 4, 4), rule.offset);
  }
}

/** One time an event comes round: the event itself, and the days people search for it. */
export interface Occurrence {
  /** The event's own first and last day: the same day for Christmas, a span for Ramadan or a season. */
  from: DayString;
  to: DayString;
  /** The main day (Dec 25, Eid al-Fitr), or null for a season (Summer holidays). */
  day: DayString | null;
  /** When people search for it. */
  start: DayString;
  end: DayString;
}

function occurrencesOf(when: When, year: number): Occurrence[] {
  if ('day' in when) {
    const day = dayOfRule(when.day, year);
    return day ? [{ from: day, to: day, day, start: addDays(day, -when.before), end: addDays(day, when.after) }] : [];
  }
  if ('from' in when) {
    const from = `${year}-${when.from}`;
    const to = `${when.to < when.from ? year + 1 : year}-${when.to}`;
    return [{ from, to, day: null, start: from, end: to }];
  }
  return when.spans
    .filter((span) => Number(span.from.slice(0, 4)) === year)
    .map((span) => ({ from: span.from, to: span.to, day: span.to, start: addDays(span.from, -when.before), end: addDays(span.to, when.after) }));
}

/** The groups of an event that a country keeps. */
function groupsFor(event: SeasonalEvent, country: string): Group[] {
  return event.groups.filter((group) => group.countries === '*' || group.countries.includes(country));
}

/** The main day of an event in a country and year, for the tests and the screen. Null when the country does not keep it. */
export function seasonalDay(eventId: string, country: string, year: number): DayString | null {
  const event = EVENTS.find((entry) => entry.id === eventId);
  if (!event) return null;
  for (const group of groupsFor(event, country)) {
    const found = occurrencesOf(group.when, year).find((occurrence) => occurrence.day && occurrence.day.startsWith(String(year)));
    if (found) return found.day;
  }
  return null;
}

// --- keywords --------------------------------------------------------------------------

const ANIMALS = ['monkey', 'rooster', 'dog', 'pig', 'rat', 'ox', 'tiger', 'rabbit', 'dragon', 'snake', 'horse', 'goat'];

function fill(term: string, year: number): string {
  return term.replace('{year}', String(year)).replace('{animal}', ANIMALS[((year % 12) + 12) % 12]);
}

/** The words a country searches with for an event, in its store language: its region's wording first. */
function wordsFor(event: SeasonalEvent, group: Group, country: string): string[] {
  const locale = listingLanguageFor(country);
  const language = locale.split('-')[0];
  const pick = (keywords: Keywords | undefined) => keywords?.[locale as KeywordKey] ?? keywords?.[language as KeywordKey];
  return pick(group.keywords) ?? pick(event.keywords) ?? [];
}

export interface SeasonalIdea {
  term: string;
  /** Why it is on the list: the event and its date, for the line under the idea. */
  why: string;
  event: string;
  eventName: string;
  start: DayString;
  end: DayString;
  day: DayString | null;
  approximate: boolean;
  /** The event runs now; otherwise it starts within the lead. */
  now: boolean;
  /** Days until it starts, 0 once it runs. */
  startsIn: number;
}

function whenWords(occurrence: Occurrence, approximate: boolean): string {
  const about = approximate ? 'about ' : '';
  // Never more than three weeks off, so the year goes without saying.
  const day = (value: DayString) => formatDay(value, { withYear: false });
  if (occurrence.from === occurrence.to) return `${about}${day(occurrence.from)}`;
  return `${about}${day(occurrence.from)} to ${day(occurrence.to)}`;
}

/**
 * The seasonal keywords for a country on a day: every event it keeps that runs
 * now or starts within `lead` days, running ones first, each keyword once.
 */
export function seasonalIdeas(country: string, today: DayString, options: { exclude?: Set<string>; lead?: number; limit?: number } = {}): SeasonalIdea[] {
  const lead = options.lead ?? SEASONAL_LEAD_DAYS;
  const year = parseDay(today).getUTCFullYear();
  const found: Array<{ event: SeasonalEvent; occurrence: Occurrence; words: string[]; year: number }> = [];
  for (const event of EVENTS) {
    for (const group of groupsFor(event, country)) {
      const words = wordsFor(event, group, country);
      if (words.length === 0) continue;
      for (const candidate of [year - 1, year, year + 1]) {
        for (const occurrence of occurrencesOf(group.when, candidate)) {
          if (today < addDays(occurrence.start, -lead) || today > occurrence.end) continue;
          found.push({ event, occurrence, words, year: Number((occurrence.day ?? occurrence.start).slice(0, 4)) });
        }
      }
    }
  }
  found.sort((a, b) => {
    const aNow = today >= a.occurrence.start;
    const bNow = today >= b.occurrence.start;
    if (aNow !== bNow) return aNow ? -1 : 1;
    return aNow ? a.occurrence.end.localeCompare(b.occurrence.end) : a.occurrence.start.localeCompare(b.occurrence.start);
  });
  const seen = new Set<string>();
  const out: SeasonalIdea[] = [];
  for (const entry of found) {
    const now = today >= entry.occurrence.start;
    for (const word of entry.words) {
      const term = normalizeTerm(fill(word, entry.year));
      if (!term || seen.has(term) || options.exclude?.has(term)) continue;
      seen.add(term);
      out.push({
        term,
        why: `${entry.event.name}, ${whenWords(entry.occurrence, !!entry.event.approximate)}`,
        event: entry.event.id,
        eventName: entry.event.name,
        start: entry.occurrence.start,
        end: entry.occurrence.end,
        day: entry.occurrence.day,
        approximate: !!entry.event.approximate,
        now,
        startsIn: now ? 0 : daysBetween(today, entry.occurrence.start),
      });
    }
  }
  return options.limit ? out.slice(0, options.limit) : out;
}

/** The hint over the list of seasonal ideas. */
export const SEASONAL_IDEAS_HINT = `Searches that come back every year around events in this country, from ${SEASONAL_LEAD_DAYS} days before each one starts`;
