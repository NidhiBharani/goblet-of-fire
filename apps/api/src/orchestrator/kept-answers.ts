import { createHash } from 'node:crypto';

/** So many answers are kept of one kind. The one not used for longest goes first. */
const MOST = 500;

/**
 * Keeps the answers of the grading service that depend on nothing but the request, by the content of
 * that request. Another request is always worked out, and the same one only once: whoever asks while
 * it is being worked out waits for the one answer. A failure is not kept.
 */
export function keepAnswers<Answer>() {
  const answers = new Map<string, Promise<Answer>>();
  return (request: object, workOut: () => Promise<Answer>): Promise<Answer> => {
    const key = createHash('sha256').update(JSON.stringify(request)).digest('base64');
    const answer = answers.get(key) ?? workOut();
    answers.delete(key);
    answers.set(key, answer);
    answer.catch(() => answers.delete(key));
    const [oldest] = answers.keys();
    if (answers.size > MOST && oldest !== undefined) answers.delete(oldest);
    return answer;
  };
}
