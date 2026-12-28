import { onScopeDispose, watch } from 'vue';

/** The API says something at least every 5 seconds, so a stream silent for this long is broken. */
const SILENCE_LIMIT_MS = 15_000;
const OPEN_AGAIN_AFTER_MS = 2_000;

/**
 * Follows a stream of server-sent events that says when an answer has changed, and reads the answer
 * again each time. It follows for as long as `path` gives an address.
 *
 * Nothing is lost with a connection. The first message on every stream says how things are now, so
 * a new stream leads to a new reading, whatever was missed in between.
 */
export function useChanges(
  path: () => string | undefined,
  readAgain: () => Promise<unknown>,
  changed?: (data: unknown) => boolean,
): void {
  let close = () => {};
  watch(
    path,
    (address) => {
      close();
      close = address === undefined ? () => {} : follow(address, oneAtATime(readAgain), changed);
    },
    { immediate: true },
  );
  onScopeDispose(() => {
    close();
  });
}

/** Keeps a stream open until it is told to stop, which is what it returns. */
function follow(
  address: string,
  read: () => Promise<void>,
  changed?: (data: unknown) => boolean,
): () => void {
  let source: EventSource;
  let timer: ReturnType<typeof setTimeout>;

  const open = () => {
    source = new EventSource(`/api${address}`);
    source.addEventListener('message', (event: MessageEvent<string>) => {
      stillThere();
      if (!changed || changed(JSON.parse(event.data))) void read();
    });
    source.addEventListener('unchanged', stillThere);
    source.addEventListener('error', () => {
      // The browser connects again by itself after a drop, but not after an answer that is no stream.
      if (source.readyState === EventSource.CLOSED) lost();
    });
    stillThere();
  };
  const stillThere = () => {
    clearTimeout(timer);
    timer = setTimeout(lost, SILENCE_LIMIT_MS);
  };
  const lost = () => {
    source.close();
    clearTimeout(timer);
    timer = setTimeout(open, OPEN_AGAIN_AFTER_MS);
    // This finds out why, and shows it to the person.
    void read();
  };

  open();
  return () => {
    source.close();
    clearTimeout(timer);
  };
}

/** Calls made while one is going on become one more, after it. */
function oneAtATime(read: () => Promise<unknown>): () => Promise<void> {
  let going = false;
  let again = false;
  return async () => {
    again = true;
    if (going) return;
    going = true;
    while (again) {
      again = false;
      await read();
    }
    going = false;
  };
}
