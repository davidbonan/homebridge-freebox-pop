export class PlayerAddress {
  private current: string;
  private readonly unanswered = new Set<string>();

  constructor(host: string) {
    this.current = host;
  }

  host(): string {
    return this.current;
  }

  markAnswered(): void {
    this.unanswered.clear();
  }

  markUnanswered(): void {
    this.unanswered.add(this.current);
  }

  // another player in the house refuses our keys: it ends up unanswered and the next announced host is tried
  moveAmong(announcedHosts: string[]): void {
    const untried = announcedHosts.find((host) => !this.unanswered.has(host));
    if (untried) this.current = untried;
    else this.unanswered.clear();
  }
}
