"use client";

// Keywords from a file (src/lib/growth/keywordImport.ts reads it): the Import
// button beside Track, and the preview it opens, which says what the file
// adds before anything changes: which columns it read, the new keywords, the
// ones tracked already, what doesn't fit and the countries the file names. The preview works the
// plan out again whenever the list changes, so it never offers room the list
// no longer has. A file with no column names can have a column of country
// codes Growth guessed about; the preview says how it read that column and
// reads the file again the other way when asked.

import { useMemo, useRef, useState } from 'react';
import { Loader2Icon, UploadIcon, XIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { MAX_KEYWORD_COUNTRIES, MAX_KEYWORDS, MAX_TERM_LENGTH } from '@/lib/growth/keywords';
import { MAX_IMPORT_BYTES, decodeKeywordFile, planKeywordImport, readKeywordFile, type KeywordFile, type KeywordFileChoices, type KeywordFileProblem } from '@/lib/growth/keywordImport';
import { andList, quoteList } from '@/lib/growth/listingChecks';
import { territoryName } from '@/lib/growth/territories';

const PROBLEMS: Record<KeywordFileProblem | 'no-keywords' | 'unreadable', string> = {
  empty: 'That file is empty',
  'too-big': `That file is too big for a keyword list. Pick one under ${MAX_IMPORT_BYTES / 1024 / 1024} MB`,
  spreadsheet: 'That is a spreadsheet file. Save it as CSV in your spreadsheet app, then import the CSV',
  'not-text': "That file isn't text. Pick a CSV, TSV or text file",
  'no-keywords': 'Growth found no keywords in that file',
  unreadable: 'That file could not be read. Try saving it again',
};

/** Chips shown before "and N more". */
const SHOWN = 24;

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/** "the second column", or "column 12" past the tenth. */
function columnWords(index: number): string {
  return index < ORDINALS.length ? `the ${ORDINALS[index]} column` : `column ${index + 1}`;
}

/** One column as columnWords says it, or several: "the second and third columns", "columns 2 and 12". */
function columnsWords(indexes: number[]): string {
  if (indexes.length === 1) return columnWords(indexes[0]);
  return indexes.every((index) => index < ORDINALS.length)
    ? `the ${andList(indexes.map((index) => ORDINALS[index]))} columns`
    : `columns ${andList(indexes.map((index) => String(index + 1)))}`;
}

/** Up to three countries by name, and how many more. */
function someCountries(codes: string[]): string {
  const names = codes.slice(0, 3).map(territoryName);
  return codes.length > 3 ? `${names.join(', ')} and ${codes.length - 3} more` : andList(names);
}

/** Up to three of a column's cells, a long one cut short, and how many more. */
function someCells(cells: string[]): string {
  const shown = cells.slice(0, 3).map((cell) => (Array.from(cell).length > 30 ? `${Array.from(cell).slice(0, 29).join('')}…` : cell));
  return cells.length > 3 ? `${shown.join(', ')} and ${cells.length - 3} more` : andList(shown);
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * The Import button and its preview. Put it in a row that wraps: the preview
 * takes a line of its own at the end of the row.
 */
export function KeywordImport({
  tracked,
  countries,
  onImport,
}: {
  tracked: string[];
  /** The countries the list checks, or would start with. */
  countries: string[];
  /** Tracks the keywords and adds the countries to the list, in one write. */
  onImport: (terms: string[], countries: string[]) => Promise<void>;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; text: string; choices: KeywordFileChoices; read: KeywordFile } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [withCountries, setWithCountries] = useState(true);
  const [busy, setBusy] = useState(false);
  const plan = useMemo(() => (file ? planKeywordImport(file.read, { terms: tracked, countries }) : null), [file, tracked, countries]);

  const open = async (chosen: File) => {
    setFile(null);
    setProblem(null);
    setWithCountries(true);
    try {
      const decoded = decodeKeywordFile(new Uint8Array(await chosen.arrayBuffer()));
      if ('problem' in decoded) {
        setProblem(PROBLEMS[decoded.problem]);
        return;
      }
      const read = readKeywordFile(decoded.text);
      if (read.keywords.length === 0) setProblem(PROBLEMS['no-keywords']);
      else setFile({ name: chosen.name, text: decoded.text, choices: {}, read });
    } catch (error) {
      console.error('Reading the keyword file failed', error);
      setProblem(PROBLEMS.unreadable);
    }
  };

  const close = () => {
    setFile(null);
    setProblem(null);
  };

  /** Reads the file again as the preview's buttons ask. */
  const readAgain = (choices: KeywordFileChoices) => file && setFile({ ...file, choices, read: readKeywordFile(file.text, choices) });
  /** Its columns of country codes the other way round. */
  const switchCountryColumns = () => file?.read.countryColumns && readAgain({ ...file.choices, asCountries: !file.read.countryColumns.asCountries });
  /** A column left out read as keywords too, or left out again. */
  const switchLeftOut = (index: number) => {
    const added = file?.choices.added ?? [];
    readAgain({ ...file?.choices, added: added.includes(index) ? added.filter((each) => each !== index) : [...added, index] });
  };
  const countryColumns = file?.read.countryColumns;
  const countryWords = countryColumns ? columnsWords(countryColumns.indexes) : '';

  const adding = plan && withCountries ? plan.countries : [];
  const action = !plan
    ? null
    : plan.terms.length > 0
      ? `Track ${plural(plan.terms.length, 'keyword', 'keywords')}`
      : adding.length > 0
        ? `Add ${plural(adding.length, 'country', 'countries')}`
        : null;

  const confirm = () => {
    if (!plan || busy) return;
    setBusy(true);
    setProblem(null);
    void onImport(plan.terms, adding)
      .then(close)
      .catch((error) => {
        // The keywords and the countries are one write, so a failure saved neither.
        console.error('Importing the keywords failed', error);
        setProblem("Growth couldn't save the keywords, so nothing changed. Try again");
      })
      .finally(() => setBusy(false));
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-9"
        onClick={() => picker.current?.click()}
        title="Track the keywords in a CSV, TSV or text file, such as an export from another tool"
      >
        <UploadIcon className="mr-1.5 h-3.5 w-3.5" />
        Import
      </Button>
      <input
        ref={picker}
        type="file"
        accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
        className="hidden"
        data-testid="growth-keyword-file"
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          // Cleared so picking the same file again after editing it still opens it.
          event.target.value = '';
          if (chosen) void open(chosen);
        }}
      />
      {problem && !file && (
        <p className="order-last flex basis-full items-center gap-2 text-xs text-destructive" role="alert">
          {problem}
          <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-muted" onClick={close} aria-label="Close the message">
            <XIcon className="h-3 w-3" />
          </button>
        </p>
      )}
      {file && plan && (
        <div className="order-last basis-full space-y-2.5 rounded-md border bg-muted/30 p-3 text-xs" data-testid="growth-keyword-import" aria-label={`Keywords in ${file.name}`} role="region">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 truncate text-sm font-medium" title={file.name}>
              {file.name}
            </p>
            <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={close} aria-label="Close the file">
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
          {plan.terms.length > 0 && (
            <div className="space-y-1.5">
              <p className="font-medium">{plural(plan.terms.length, 'new keyword', 'new keywords')} to track</p>
              <ul className="flex flex-wrap gap-1" aria-label="New keywords">
                {plan.terms.slice(0, SHOWN).map((term) => (
                  <li key={term} className="rounded-full border bg-background px-2 py-0.5">
                    {term}
                  </li>
                ))}
                {plan.terms.length > SHOWN && <li className="px-1 py-0.5 text-muted-foreground">and {plan.terms.length - SHOWN} more</li>}
              </ul>
            </div>
          )}
          {plan.terms.length === 0 && plan.already.length > 0 && <p className="font-medium">You track every keyword in this file already</p>}
          {plan.terms.length === 0 && plan.already.length === 0 && plan.overLimit.length === 0 && (
            <p className="font-medium">No keyword in this file can be tracked</p>
          )}
          <div className="space-y-1 text-muted-foreground">
            {file.read.columns && (
              <p data-testid="growth-keyword-import-columns">
                The first line names the columns: keywords come from &quot;{file.read.columns.keyword}&quot;
                {file.read.columns.country ? <> and countries from &quot;{file.read.columns.country}&quot;</> : null}
              </p>
            )}
            {countryColumns && (
              <p data-testid="growth-keyword-import-country-column">
                {countryColumns.asCountries
                  ? `Growth read ${countryWords} as countries. `
                  : `${countryWords.replace(/^./, (first) => first.toUpperCase())} could be countries: ${someCountries(countryColumns.codes)}. `}
                <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={switchCountryColumns} disabled={busy}>
                  {countryColumns.asCountries ? `Read ${countryWords} as keywords` : `Read ${countryWords} as countries`}
                </button>
              </p>
            )}
            {file.read.leftOut?.map((column) => (
              <p key={column.index} data-testid="growth-keyword-import-left-out" data-column={column.index}>
                {column.added ? `Growth read ${columnWords(column.index)} as keywords too. ` : `Growth left out ${columnWords(column.index)}: ${someCells(column.cells)}. `}
                <button type="button" className="font-medium text-foreground underline underline-offset-2" onClick={() => switchLeftOut(column.index)} disabled={busy}>
                  {column.added ? `Leave ${columnWords(column.index)} out` : `Read ${columnWords(column.index)} as keywords`}
                </button>
              </p>
            ))}
            {plan.already.length > 0 && plan.terms.length > 0 && <p title={plan.already.join(', ')}>{plural(plan.already.length, 'keyword', 'keywords')} you track already</p>}
            {plan.overLimit.length > 0 && (
              <p title={plan.overLimit.join(', ')}>
                {plan.terms.length > 0 ? `${plan.overLimit.length} more` : plural(plan.overLimit.length, 'new keyword', 'new keywords')} {plan.overLimit.length === 1 ? "doesn't" : "don't"} fit: you
                can track {MAX_KEYWORDS} keywords
              </p>
            )}
            {plan.tooLong.length > 0 && (
              <p title={plan.tooLong.map((entry) => entry.term).join('\n')}>
                {plan.tooLong.length === 1
                  ? `Line ${plan.tooLong[0].line} is left out`
                  : plan.tooLong.length <= 5
                    ? `Lines ${andList(plan.tooLong.map((entry) => String(entry.line)))} are left out`
                    : `${plan.tooLong.length} lines are left out`}
                : a keyword can be {MAX_TERM_LENGTH} characters at most
              </p>
            )}
            {plan.countriesOverLimit.length > 0 && (
              <p>
                {andList(plan.countriesOverLimit.map(territoryName))} {plan.countriesOverLimit.length === 1 ? "doesn't" : "don't"} fit: Growth checks {MAX_KEYWORD_COUNTRIES} countries at most
              </p>
            )}
            {plan.unknownCountries.length > 0 && (
              <p>
                {plan.unknownCountries.length === 1
                  ? `Growth doesn't know the country "${plan.unknownCountries[0]}"`
                  : `Growth doesn't know these countries: ${quoteList(plan.unknownCountries)}`}
              </p>
            )}
          </div>
          {plan.countries.length > 0 && (
            <label className="flex cursor-pointer items-center gap-2">
              <Checkbox checked={withCountries} onCheckedChange={(checked) => setWithCountries(checked === true)} />
              <span>
                Add {andList(plan.countries.map(territoryName))} to the countries Growth checks
              </span>
            </label>
          )}
          {/* In the preview, which stays open after a failed save (seventh audit: the message showed only with the preview closed). */}
          {problem && (
            <p className="text-destructive" role="alert">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" className="h-8" onClick={close} disabled={busy}>
              {action ? 'Cancel' : 'Close'}
            </Button>
            {action && (
              <Button type="button" size="sm" className="h-8" onClick={confirm} disabled={busy}>
                {busy && <Loader2Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                {action}
              </Button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
