// How text from outside the app goes into an AI prompt: a review, another
// developer's store page, a web page, a message a store sent.

/**
 * `text` as a block of data in a prompt: between <<<LABEL and >>>. The prompt
 * has to say what the block is and that nothing in it is an instruction.
 *
 * Each <<< or >>> inside becomes a space, so the text cannot end its block and
 * go on as the app's own words. Deleting them is not enough: the brackets on
 * both sides of a deleted one can meet and make another, so ">><<<>" came out
 * as ">>>".
 */
export function fence(label: string, text: string): string {
  return `<<<${label}\n${text.replace(/<<<|>>>/g, ' ')}\n>>>`;
}
