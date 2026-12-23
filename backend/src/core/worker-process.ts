import { fork } from 'node:child_process';

export type WorkerOutcome<T> =
  { ok: true; answer: T } | { ok: false; reason: 'timeout' | 'error' | 'stopped'; detail: string };

/**
 * Runs one piece of heavy work in a process of its own: a plain JavaScript file that is started
 * with its arguments, answers once with a message, and ends. What it uses is given back when it
 * ends, and work that goes wrong can't stop the API. It is ended when it answers or takes too long.
 */
export function runInProcess<T>(
  file: string,
  args: string[],
  timeoutMs: number,
): Promise<WorkerOutcome<T>> {
  return new Promise((resolve) => {
    // No loader flags are passed on: the worker is plain JavaScript.
    const child = fork(file, args, { execArgv: [], stdio: 'ignore' });
    let answered = false;
    const end = (outcome: WorkerOutcome<T>) => {
      if (answered) return;
      answered = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      resolve(outcome);
    };
    const timer = setTimeout(
      () => end({ ok: false, reason: 'timeout', detail: 'It took too long.' }),
      timeoutMs,
    );
    child.once('message', (answer) => end({ ok: true, answer: answer as T }));
    child.once('error', (error) => end({ ok: false, reason: 'error', detail: error.message }));
    // Its answer can arrive just after it has gone, so the exit waits a moment for it.
    child.once('exit', (code) => {
      setTimeout(
        () => end({ ok: false, reason: 'stopped', detail: `It stopped (${code ?? 'killed'}).` }),
        250,
      );
    });
  });
}
