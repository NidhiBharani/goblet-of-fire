/** A longer line is no trace event of the runner's, and is not kept in memory. */
const LONGEST_LINE = 50_000_000;
const HEADER = 8;
const STDOUT = 1;
const NEW_LINE = 10;

/**
 * Reads the lines a container printed on standard output. Docker sends them in frames: a byte that
 * names the output, three empty ones, the length in four, and then the text.
 */
export async function* readStdoutLines(
  stream: AsyncIterable<Uint8Array>,
): AsyncGenerator<string, void> {
  let pending = Buffer.alloc(0);
  let line: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream) {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= HEADER) {
      const end = HEADER + pending.readUInt32BE(4);
      if (pending.length < end) break;
      const text = pending[0] === STDOUT ? pending.subarray(HEADER, end) : Buffer.alloc(0);
      pending = pending.subarray(end);
      let from = 0;
      for (let at = text.indexOf(NEW_LINE); at >= 0; at = text.indexOf(NEW_LINE, from)) {
        add(text.subarray(from, at));
        if (length <= LONGEST_LINE) yield Buffer.concat(line).toString('utf8');
        line = [];
        length = 0;
        from = at + 1;
      }
      add(text.subarray(from));
    }
  }

  function add(part: Buffer): void {
    length += part.length;
    // Copied, so that the frame it came in can be let go.
    if (length <= LONGEST_LINE) line.push(Buffer.from(part));
    else line = [];
  }
}
