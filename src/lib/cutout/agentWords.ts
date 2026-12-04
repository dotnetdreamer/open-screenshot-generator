// What the agents' remove_background says while its model downloads. A
// one-off CLI command reads these words to know it should wait for the
// download and ask again (cli/src/driver/cutoutWait.ts), so both sides take
// them from here. Nothing is imported: the CLI bundles this file.

export const DOWNLOAD_STARTED = 'The cut-out model is downloading for the first time. Call remove_background again in a minute or two.';

/** How long an agent's call waits for a download's first bytes before it answers (startCutoutDownload). */
export const FIRST_BYTES_MS = 15_000;

/**
 * A download with nothing back by then. It goes on, but it isn't called
 * coming: a connection that answers nothing never brings it.
 */
export const DOWNLOAD_SILENT = `The cut-out model's download started, but nothing has arrived in ${FIRST_BYTES_MS / 1000} seconds. Check the internet connection, then call remove_background again in a minute.`;

/** A download under way, `received` of `total` as a person reads them. */
export function stillDownloading(received: string, total: string): string {
  return `The cut-out model is still downloading (${received} of ${total}). Call remove_background again in a minute.`;
}

/** Whether a remove_background answer says its model is downloading, and nothing else is wrong. */
export function saysModelDownloading(message: string): boolean {
  return (
    message.includes('The cut-out model is downloading for the first time') ||
    message.includes('The cut-out model is still downloading') ||
    message.includes("The cut-out model's download started, but nothing has arrived")
  );
}
