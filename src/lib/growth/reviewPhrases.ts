// Phrases people repeat in bad reviews, as keyword ideas.
//
// Reviewers describe an app in their own words, which are often the words
// they would search with: "offline mode", "dark mode", "with friends". This
// file finds the phrases of one to three words that come up again and again
// in reviews of 3 stars or fewer, for the user's app and for the apps the user
// follows, and counts each phrase once per review.
//
// A phrase never crosses a sentence, a comma or a line break, and never
// starts or ends with a function word ("the", "und", "pour") or with filler
// reviewers add ("just", "please", "really", "terrible"). Those words can sit
// inside a phrase ("easy to use", "play with friends"). A word that says
// little alone ("app", "game", "update") can end a phrase ("budget app",
// "board game") but never starts one, so it is never a phrase by itself.
// Numbers and version numbers ("0.78.8", "v2") break a phrase, and so does a
// contraction of "not" ("doesn't", "doesnt", French "n'est"), so "sync
// doesn't work" gives "sync" and "work". An English "n't" breaks it whatever
// language the review is read as. Other contractions read as their first
// word ("it's" is "it"), and French and Italian elisions keep the word after
// the apostrophe ("l'application" is "application").
//
// Each review's language is guessed from its function words, apostrophes
// left out, with the store's language for the review (a Google Play review's
// own, or the country's) as the tie-break. Chinese, Japanese and Thai are
// split into words with Intl.Segmenter where the engine has it, and their
// phrases are written without spaces; without it they are left out rather
// than guessed.

import { normalizeTerm } from './keywords';
import type { PublicReview } from './publicReviews';
import { listingLanguageFor } from './territories';
import type { StoreReview } from './types';

/** A review as phrase finding reads it, from the user's own reviews or another app's. */
export interface PhraseReview {
  id: string;
  appId: string;
  rating: number;
  title: string;
  body: string;
  /** Two letter country code, when the store says where the reviewer is. */
  territory?: string;
  /** The reviewer's language as the store gives it ("de-DE"), Google Play only. */
  language?: string;
}

/** A phrase found in several bad reviews. */
export interface ReviewPhrase {
  /** As keywords are kept: lowercase, single spaces (none for languages written without them). */
  phrase: string;
  words: number;
  /** Reviews it appears in, each counted once. */
  reviews: number;
  /** The average stars of those reviews. */
  stars: number;
  /** Ids of up to three of those reviews, newest input first. */
  examples: string[];
  /** Reviews it appears in, per app id. */
  byApp: Record<string, number>;
  /** The language the phrase was found in, as a two letter code. */
  language: PhraseLanguage;
}

/** Reviews with this many stars or fewer are read. */
export const LOW_STARS = 3;
/** A phrase needs this many reviews to be an idea. */
export const MIN_REVIEWS = 2;
/** The longest phrase, in words. */
export const MAX_PHRASE_WORDS = 3;

export type PhraseLanguage = 'en' | 'es' | 'de' | 'fr' | 'pt' | 'it' | 'nl' | 'ru' | 'tr' | 'id' | 'pl' | 'ar' | 'ja' | 'zh' | 'ko' | 'th';

// --- words that never start or end a phrase --------------------------------------------

const list = (text: string) => new Set(text.split(/\s+/).filter(Boolean));

/**
 * Function words, pronouns, helper verbs and the filler reviewers write, per
 * language. Opinion words ("great", "nul", "pésimo") are here too: they say
 * how a reviewer feels, which nobody types into a store's search.
 */
const STOP: Record<PhraseLanguage, Set<string>> = {
  en: list(`
    a about above after again against all almost also always am an and any anymore anyone anything are as at away
    back be because been before being below between both but by can could did do does doing done down during
    each either else enough even ever every everytime few for from further get gets getting got gotten go goes going gone
    had has have having he her here hers him his how however i if in into is it its itself just keep keeps kept know
    let lets like likes liked many may me might more most much must my myself never no nor not now of off often on once
    only or other others our out over own per please pls plz quite rather really same says said see seems seem she should
    since so some sometimes soon still such than that the their them then there these they thing this those though
    through thus to too tried try trying under until up upon us very via want wants wanted was we well were what
    whatever when where whether which while who whom whose why will with within without would yes yet you your
    yours im ive id ill dont doesnt didnt cant cannot couldnt wont wouldnt shouldnt isnt wasnt arent werent havent hasnt hadnt
    thats theres whats lets youre theyre were u ur ok okay lol omg wow hi hello hey thanks thank guys dev devs
    developer developers anyway already ago today yesterday tomorrow lot lots bit little less least whole literally
    honestly totally completely absolutely extremely super pretty actually basically seriously simply definitely
    probably maybe sure make makes made making think thought say give gave take took put look looks looked come comes
    came able unable need needs needed missing add added fix fixed wish hope
    good bad great nice terrible horrible awful worst best better worse love loved loving hate hated hates fun boring
    cool amazing awesome poor perfect excellent fine decent stupid useless annoying annoyed disappointed disappointing
    garbage trash rubbish sucks suck sucked ridiculous frustrating frustrated unfortunately sadly glad happy sad angry
    waste wasted pathetic`),
  es: list(`
    a al algo algunos algunas ante antes aqui aquí asi así aun aún cada casi como cómo con contra cual cuál cuando cuándo
    de del desde despues después donde dónde durante e el él ella ellas ellos en entonces entre era eres es esa ese eso esta
    está estan están estar este esto estoy fue fui ha han has hasta hay he hace hacer hago haber la las le les lo los luego
    mas más me mi mis mucho muchos muy nada ni no nos nosotros nunca o os otra otro otros para pero poco por porque
    puede pueden puedo que qué quien quién se sea ser si sí siempre sin sobre solo sólo son su sus tambien también tan
    tanto te tengo tiene tienen todo todos tu tú un una uno unos unas y ya yo favor hola gracias ahora aun todavia todavía
    bien mal bueno buena buenos malo mala malos excelente horrible pésimo pésima pesimo genial increible increíble
    terrible basura falta faltan necesito necesita quiero quisiera debería deberían`),
  de: list(`
    ab aber alle allem alles als also am an auch auf aus bei beim bin bis bitte da damit dann das dass daß dem den denn der des
    die dies diese diesem diesen dieser dieses doch dort du durch ein eine einem einen einer eines einfach er es etwas euch
    für gibt hab habe haben hat hatte hätte ich ihr ihre im immer in ist ja jetzt kann kein keine keinen man mehr mein meine
    mich mir mit muss nach nicht nichts noch nur ob oder ohne schon sehr sein seine sich sie sind so soll über um und uns
    unter viel viele vom von vor war waren was weil wenn werden wie wieder wird wir wo zu zum zur ganz total echt mal
    leider danke hallo gut schlecht super toll schade mies schrecklich nervig fehlt fehlen brauche braucht möchte sollte wünsche`),
  fr: list(`
    à a ai ais ait as au aux avec avoir avez ça ce ces cet cette c d dans de des donc du elle elles en est et été être eu
    fait faire il ils j je jamais l la le les leur lui m ma mais me même mes moi mon n ne ni nous on ont ou où par pas
    peu peut peux plus pour qu que quand qui quoi s sa sans se ses si son sont sur t ta te tes toi ton toujours tous tout
    toute toutes très trop tu un une vos votre vous y encore déjà bien mal bon bonne nul nulle super génial merci svp stp
    vraiment juste horrible manque besoin veux voudrais faudrait devrait`),
  pt: list(`
    a ao aos as à às com como da das de do dos e é ela ele eles em entre era essa esse esta está estão este eu foi há
    isso isto já lhe mais mas me meu minha muito na nas não nem no nos nós o os ou para pela pelo por porque pra que
    quando se sem ser seu sua só também te tem tenho ter um uma uns umas você vc sempre nunca ainda agora depois
    favor obrigado obrigada bom boa ruim ótimo otimo péssimo pessimo horrível horrivel falta preciso precisa quero deveria`),
  it: list(`
    a ad al alla alle allo anche che chi ci come con da dal dalla dei del della delle dello di e è ed gli ha hanno ho i il
    in io la le lei lo loro lui ma mi mio mia ne nel nella no non o per perché perche più poi quando quello quella
    questa questo se sempre senza si sono su sua suo sul sulla ti tra tu tutto tutti un una uno vi già ancora mai
    molto troppo grazie bene male bello bella brutto ottimo pessimo orribile manca mancano serve vorrei dovrebbe`),
  nl: list(`
    aan al alle als bij dan dat de deze die dit doen door dus een en er geen had heb hebben heeft het hij hoe ik in is ja
    je kan kunnen maar me meer met mijn moet na naar niet niets nog nu of om ons ook op over te tot u uit van veel voor
    was wat we wel wij wordt zal ze zelf zich zij zijn zo zoals goed slecht super helaas jammer bedankt`),
  ru: list(`
    и в во не что он на я с со как а то все всё она так его но да ты к у же вы за бы по только ее её мне было вот от меня
    еще ещё нет о из ему теперь когда даже ну ли если уже или ни быть был него до вас опять уж вам ведь там потом себя
    ничего ей может они тут где есть надо для мы тебя их чем была сам без чего раз тоже себе под будет тогда кто этот
    того потому этого какой совсем здесь этом один почти мой тем чтобы сейчас были куда зачем всех никогда можно при
    больше тот через эти нас про всего них много очень это пожалуйста спасибо хорошо плохо ужасно отлично супер`),
  tr: list(`
    acaba ama ancak artık aslında az bana bazı belki ben beni benim bile bir biraz biri birkaç bize biz bu buna bunu bunun
    çok çünkü da daha de diye en gibi hem hep hepsi her hiç için ile ise işte kadar kez ki kim mı mi mu mü nasıl ne neden
    niye o olan olarak oldu olmak olur ona onu onun sadece sana sen şey şu tüm ve veya ya yani yine yok var lütfen
    teşekkürler güzel kötü berbat harika süper`),
  id: list(`
    ada adalah agar aja akan aku anda apa atau bagi bahwa banyak belum bisa buat dalam dan dari dengan di dia gak ga
    harus hanya ini itu jadi jangan juga kalau kami kamu karena ke kenapa ketika kita lagi lebih mau masih mereka nya
    oleh pada para saat saja sangat saya sekali sama setelah sudah tapi tidak untuk yang tolong terima kasih bagus
    jelek mantap keren`),
  pl: list(`
    a aby ale bardzo bez bo by był była było być co czy dla do gdy go i ich jak jest jestem jej jego już każdy kiedy ma
    mam mi mnie mój moja może na nam nie nic no o od on ona one oni po pod przez przy się są ta tak tam te tego tej
    teraz też to tu tylko w we więc z za że żeby proszę dziękuję dobrze źle super świetna`),
  ar: list(`
    في من على و ما لا هذا هذه عن مع إلى الى أن ان كل هو هي انا أنا لم لن قد كان تم يا او أو ثم بعد قبل عند جدا جيد سيء رائع
    شكرا`),
  ja: list(`
    の が は を に で と も て た だ です ます し ない な ね よ か から まで より へ や けど でも この その あの こと もの これ
    それ あれ いる ある する なる できる ください とても すごく 本当 ちょっと`),
  zh: list(`
    的 了 是 我 你 他 她 在 有 不 也 就 都 很 还 和 吗 吧 啊 呢 这 那 个 一 没有 什么 怎么 可以 因为 所以 但是 如果 就是 一个 我们 他们`),
  ko: list(`이 가 은 는 을 를 에 의 도 로 으로 와 과 하고 그리고 그런데 너무 정말 진짜 좀 더 잘 안 못 저 제 나 내 그 이거 이것 그것 수 것 때`),
  th: list(`ไม่ ที่ และ ของ ใน เป็น มี ได้ ให้ จะ ก็ ว่า แต่ กับ การ นี้ มาก ครับ ค่ะ คะ นะ`),
};

/** Words in every language's reviews that never start or end a phrase. */
const EVERYWHERE = list('lol ok okay pls plz xd omg wtf');

/** Weak in every language: reviewers everywhere call it the app. */
const WEAK_EVERYWHERE = list('app apps');

/**
 * Words that say little on their own. They can end a phrase ("budget app",
 * "board game") or sit inside one, but never start one.
 */
const WEAK: Record<PhraseLanguage, Set<string>> = {
  en: list(`apps application game games thing things stuff time times people money phone device devices iphone ipad android
    version versions update updates review reviews star stars rating ratings day days week weeks month months year years
    way problem problems issue issues everything anything something nothing one ones someone everyone`),
  es: list('aplicación aplicacion juego juegos cosa cosas tiempo dinero teléfono telefono celular móvil movil versión version actualización actualizacion día dia días dias problema problemas'),
  de: list('spiel spiele sache sachen zeit geld handy version update updates tag tage problem probleme'),
  fr: list('appli application jeu jeux chose choses temps argent téléphone telephone version mise jour jours problème probleme problèmes'),
  pt: list('aplicativo jogo jogos coisa coisas tempo dinheiro celular versão versao atualização atualizacao dia dias problema problemas'),
  it: list('applicazione gioco giochi cosa cose tempo soldi telefono versione aggiornamento giorno giorni problema problemi'),
  nl: list('spel ding dingen tijd geld telefoon versie update dag dagen probleem'),
  ru: list('приложение игра игры время деньги телефон версия обновление день дни проблема'),
  tr: list('uygulama oyun zaman para telefon sürüm güncelleme gün sorun'),
  id: list('aplikasi game waktu uang hp versi update hari masalah'),
  pl: list('aplikacja gra czas pieniądze telefon wersja aktualizacja dzień problem'),
  ar: list('التطبيق تطبيق اللعبة لعبة'),
  ja: list('アプリ ゲーム'),
  zh: list('软件 游戏 应用'),
  ko: list('앱 게임'),
  th: list('แอป เกม'),
};

/** Languages whose phrases are written without spaces between the words. */
const NO_SPACES = new Set<PhraseLanguage>(['ja', 'zh', 'th']);

const SCRIPT: Array<[RegExp, PhraseLanguage]> = [
  [/[぀-ヿ]/u, 'ja'],
  [/[가-힯]/u, 'ko'],
  [/[฀-๿]/u, 'th'],
  [/[一-鿿]/u, 'zh'],
  [/[؀-ۿ]/u, 'ar'],
];

const SPACED: PhraseLanguage[] = ['en', 'es', 'de', 'fr', 'pt', 'it', 'nl', 'ru', 'tr', 'id', 'pl'];

/** The language of a store locale or a two letter code, when phrase finding knows it. */
function languageOfCode(code: string | undefined): PhraseLanguage | null {
  const base = (code ?? '').toLowerCase().split(/[-_]/)[0];
  return (Object.keys(STOP) as PhraseLanguage[]).includes(base as PhraseLanguage) ? (base as PhraseLanguage) : null;
}

/**
 * The language a review is written in: by script for the languages with one of
 * their own, else the language whose function words it uses most, with `hint`
 * breaking a tie or deciding a review that uses none. English when nothing says.
 * Each word is looked up without its apostrophes, as the lists write
 * contractions ("doesnt", "im").
 */
export function guessLanguage(text: string, hint?: string): PhraseLanguage {
  for (const [pattern, language] of SCRIPT) if (pattern.test(text)) return language;
  if (/[Ѐ-ӿ]/u.test(text)) return 'ru';
  const hinted = languageOfCode(hint);
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}'\u{2019}\u{2BC}]+/u)
    .map((word) => word.replace(/['\u{2019}\u{2BC}]/gu, ''))
    .filter((word) => word.length > 1);
  let best: PhraseLanguage | null = null;
  let bestHits = 0;
  for (const language of SPACED) {
    const stop = STOP[language];
    let hits = 0;
    for (const word of words) if (stop.has(word)) hits += 1;
    if (hits > bestHits || (hits === bestHits && hits > 0 && language === hinted)) {
      best = language;
      bestHits = hits;
    }
  }
  return best ?? hinted ?? 'en';
}

// --- splitting a review into words -----------------------------------------------------

/** Punctuation and symbols that end a phrase: sentences, clauses, brackets, quotes, emoji. */
const BREAKS = /[.!?;:,()[\]{}"\u{AB}\u{BB}\u{201C}\u{201D}\u{201E}\u{2026}\n\r\t|/\\\u{3002}\u{FF01}\u{FF1F}\u{FF1B}\u{FF1A}\u{3001}\u{FF0C}\u{300C}\u{300D}\u{300E}\u{300F}\u{FF08}\u{FF09}\u{3010}\u{3011}~*#=+<>_&@%$\u{20AC}\u{A3}\p{Extended_Pictographic}]|\s[-\u{2013}\u{2014}]+\s|[\u{2013}\u{2014}]/gu;
const WORD = /[\p{L}\p{M}\p{N}]+(?:['\u{2019}\u{2BC}-][\p{L}\p{M}\p{N}]+)*/gu;
const ELISION = /^(l|d|j|c|n|s|m|t|qu|jusqu|lorsqu|puisqu|un|dell|all|dall|nell|sull|quell|nessun)'(.+)$/u;
const ENGLISH_SUFFIX = /^(.+)'(s|re|ve|ll|d|m)$/u;
/** English contractions of "not" as reviewers type them without the apostrophe, and "cannot". */
const ENGLISH_NOT = list('aint arent cannot cant couldnt didnt doesnt dont hadnt hasnt havent isnt mustnt neednt shouldnt wasnt werent wont wouldnt');
/** French "n'" ("n'est") and Italian "nessun'" ("nessun'altra"): the elisions that say "not". */
const ELIDED_NOT: Partial<Record<PhraseLanguage, RegExp>> = { fr: /^n'./u, it: /^nessun'./u };

/** A word with no letter in it, or a version like "v2": both end a phrase. */
function isBreakWord(word: string): boolean {
  return !/\p{L}/u.test(word) || /^v\d+$/u.test(word);
}

/**
 * The word as phrase finding counts it: apostrophes made straight, French and
 * Italian elisions dropped, English possessives and contractions folded into
 * their first word. Null for a contraction of "not", which ends the clause:
 * any word ending in "n't", whatever language the review is read as, the
 * English ones typed without the apostrophe, and the French and Italian
 * elisions in ELIDED_NOT.
 */
function foldWord(raw: string, language: PhraseLanguage): string | null {
  const word = raw.replace(/[\u{2019}\u{2BC}]/gu, "'");
  if (word.endsWith("n't") || (language === 'en' && ENGLISH_NOT.has(word)) || ELIDED_NOT[language]?.test(word)) return null;
  if (!word.includes("'")) return word;
  if (language === 'fr' || language === 'it') {
    const elided = ELISION.exec(word);
    if (elided) return elided[2];
  }
  if (language === 'en') {
    const suffix = ENGLISH_SUFFIX.exec(word);
    if (suffix) return suffix[1];
  }
  return word;
}

function segmenterFor(language: PhraseLanguage): Intl.Segmenter | null {
  const Segmenter = (Intl as unknown as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  if (!Segmenter) return null;
  try {
    return new Segmenter(language, { granularity: 'word' });
  } catch {
    return null;
  }
}

/**
 * The clauses of a text as lists of words, lowercase, in order. A clause ends
 * at punctuation; a number, a version number or a contraction of "not" ends
 * one too. Empty for a language written without spaces when this engine
 * cannot split it into words.
 */
export function clauseWords(text: string, language: PhraseLanguage): string[][] {
  const lower = text.normalize('NFC').toLocaleLowerCase(language === 'tr' ? 'tr' : undefined);
  const out: string[][] = [];
  const segmenter = NO_SPACES.has(language) || language === 'ko' ? segmenterFor(language) : null;
  if (NO_SPACES.has(language) && !segmenter) return out;
  for (const part of lower.split(BREAKS)) {
    if (!part.trim()) continue;
    let clause: string[] = [];
    const words = segmenter
      ? Array.from(segmenter.segment(part))
          .filter((segment) => segment.isWordLike)
          .map((segment) => segment.segment)
      : part.match(WORD) ?? [];
    for (const raw of words) {
      const word = isBreakWord(raw) ? null : foldWord(raw, language);
      if (word === null) {
        if (clause.length > 0) out.push(clause);
        clause = [];
        continue;
      }
      clause.push(word);
    }
    if (clause.length > 0) out.push(clause);
  }
  return out;
}

function isStop(word: string, language: PhraseLanguage): boolean {
  if (EVERYWHERE.has(word)) return true;
  if (STOP[language].has(word)) return true;
  // Single letters ("a", "é", "y") in a language written with spaces say nothing alone.
  return !NO_SPACES.has(language) && Array.from(word).length < 2;
}

function isWeak(word: string, language: PhraseLanguage): boolean {
  return WEAK_EVERYWHERE.has(word) || WEAK[language].has(word);
}

/**
 * Every phrase of one to MAX_PHRASE_WORDS words in a clause, each once. It
 * starts with a word that counts on its own, and ends with one that is no
 * function word.
 */
export function phrasesIn(words: string[], language: PhraseLanguage): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  for (let start = 0; start < words.length; start += 1) {
    if (isStop(words[start], language) || isWeak(words[start], language)) continue;
    for (let length = 1; length <= MAX_PHRASE_WORDS && start + length <= words.length; length += 1) {
      const phrase = words.slice(start, start + length);
      if (isStop(phrase[phrase.length - 1], language)) continue;
      const key = phrase.join('\u0000');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(phrase);
    }
  }
  return out;
}

function joinWords(words: string[], language: PhraseLanguage): string {
  return words.join(NO_SPACES.has(language) ? '' : ' ');
}

// --- counting --------------------------------------------------------------------------

export function fromStoreReview(review: StoreReview): PhraseReview {
  return {
    id: review.id,
    appId: review.appId,
    rating: review.rating,
    title: review.title ?? '',
    body: review.body ?? '',
    territory: review.territory,
    language: review.language,
  };
}

export function fromPublicReview(review: PublicReview): PhraseReview {
  return { id: review.id, appId: review.appId, rating: review.rating, title: review.title ?? '', body: review.body ?? '', territory: review.territory };
}

/** The store language a review was most likely written for: its own on Google Play, else its country's. */
function hintOf(review: PhraseReview): string | undefined {
  if (review.language) return review.language;
  if (review.territory && review.territory !== 'ZZ') return listingLanguageFor(review.territory);
  return undefined;
}

interface Tally {
  words: string[];
  language: PhraseLanguage;
  reviews: Set<string>;
  stars: number;
  examples: string[];
  byApp: Map<string, number>;
}

/** Whether `inner` appears in `outer` as consecutive words. */
function contains(outer: string[], inner: string[]): boolean {
  if (inner.length >= outer.length) return false;
  for (let start = 0; start + inner.length <= outer.length; start += 1) {
    if (inner.every((word, index) => outer[start + index] === word)) return true;
  }
  return false;
}

export interface ReviewPhraseOptions {
  /** Read reviews with this many stars or fewer. LOW_STARS by default. */
  maxStars?: number;
  /** A phrase needs this many reviews. MIN_REVIEWS by default. */
  minReviews?: number;
  /** Phrases to leave out, as normalizeTerm writes them: the keywords tracked, say. */
  exclude?: Set<string>;
  limit?: number;
}

/**
 * The phrases repeated across bad reviews, most reviews first. A phrase whose
 * every review also holds a longer phrase on the list that contains it is left
 * out: "mode" adds nothing beside "dark mode" and "offline mode".
 */
export function reviewPhrases(reviews: PhraseReview[], options: ReviewPhraseOptions = {}): ReviewPhrase[] {
  const maxStars = options.maxStars ?? LOW_STARS;
  const minReviews = options.minReviews ?? MIN_REVIEWS;
  const tallies = new Map<string, Tally>();
  const counted = new Set<string>();
  for (const review of reviews) {
    if (!(review.rating >= 1 && review.rating <= maxStars)) continue;
    // A review read twice (two windows, two countries) counts once.
    const reviewKey = `${review.appId}|${review.id}`;
    if (counted.has(reviewKey)) continue;
    counted.add(reviewKey);
    const language = guessLanguage(`${review.title} ${review.body}`, hintOf(review));
    const found = new Map<string, string[]>();
    // The title and the text are read apart: a phrase never runs from one into the other.
    for (const text of [review.title, review.body]) {
      for (const clause of clauseWords(text, language)) {
        for (const phrase of phrasesIn(clause, language)) found.set(`${language}|${joinWords(phrase, language)}`, phrase);
      }
    }
    for (const [key, words] of found) {
      const tally = tallies.get(key) ?? { words, language, reviews: new Set<string>(), stars: 0, examples: [], byApp: new Map<string, number>() };
      tally.reviews.add(reviewKey);
      tally.stars += review.rating;
      if (tally.examples.length < 3) tally.examples.push(review.id);
      tally.byApp.set(review.appId, (tally.byApp.get(review.appId) ?? 0) + 1);
      tallies.set(key, tally);
    }
  }
  const kept = Array.from(tallies.values()).filter((tally) => tally.reviews.size >= minReviews);
  const out: ReviewPhrase[] = [];
  for (const tally of kept) {
    const longer = kept.filter((other) => other.language === tally.language && contains(other.words, tally.words));
    if (longer.length > 0) {
      const covering = new Set(longer.flatMap((other) => Array.from(other.reviews)));
      if (Array.from(tally.reviews).every((review) => covering.has(review))) continue;
    }
    const phrase = normalizeTerm(joinWords(tally.words, tally.language));
    if (!phrase || options.exclude?.has(phrase)) continue;
    out.push({
      phrase,
      words: tally.words.length,
      reviews: tally.reviews.size,
      stars: Math.round((tally.stars / tally.reviews.size) * 10) / 10,
      examples: tally.examples,
      byApp: Object.fromEntries(tally.byApp),
      language: tally.language,
    });
  }
  out.sort((a, b) => b.reviews - a.reviews || b.words - a.words || a.phrase.localeCompare(b.phrase));
  return options.limit ? out.slice(0, options.limit) : out;
}

// --- as keyword ideas ------------------------------------------------------------------

export interface ReviewIdea {
  term: string;
  /** Why it is on the list, for the line under the idea. */
  why: string;
  reviews: number;
  /** Reviews of the user's app among them. */
  own: number;
}

/** The hint over the list of review ideas. */
export const REVIEW_IDEAS_HINT = 'Phrases people repeat in reviews of 3 stars or fewer, of your app and the apps you follow';

/**
 * Review phrases as keyword ideas, with a line saying whose reviews they come
 * from. `ownAppId` is the user's app; every other app is one the user follows.
 */
export function reviewIdeas(phrases: ReviewPhrase[], ownAppId: string | null, limit = 12): ReviewIdea[] {
  return phrases.slice(0, limit).map((phrase) => {
    const own = ownAppId ? phrase.byApp[ownAppId] ?? 0 : 0;
    const others = phrase.reviews - own;
    const why =
      own === 0
        ? `In ${phrase.reviews} reviews of apps you follow`
        : others === 0
          ? `In ${own} of your reviews`
          : `In ${phrase.reviews} reviews, ${own} of them of your app`;
    return { term: phrase.phrase, why, reviews: phrase.reviews, own };
  });
}
