/**
 * Coalesces repeated calls while one is in flight, so a button clicked twice
 * opens one dialog and runs one operation. The next call after it settles
 * starts a fresh run.
 */
export class InFlight<T> {
  private current: Promise<T> | null = null;

  run(task: () => Promise<T>): Promise<T> {
    if (this.current) return this.current;
    const promise = task().finally(() => {
      this.current = null;
    });
    this.current = promise;
    return promise;
  }

  get busy(): boolean {
    return this.current !== null;
  }
}
