/** Quick Switcher++ (`darlal-switcher-plus`) is not installed, or installed but not enabled. */
export class QspNotInstalledError extends Error {
  readonly code = "QSP_NOT_INSTALLED";
  /** true if the plugin is installed but disabled. */
  readonly installed: boolean;
  constructor(installed = false) {
    super(
      installed
        ? "Quick Switcher++ (darlal-switcher-plus) is installed but not enabled in this vault"
        : "Quick Switcher++ (darlal-switcher-plus) is not installed in this vault",
    );
    this.name = "QspNotInstalledError";
    this.installed = installed;
  }
}

/** Obsidian could not be reached: the socket and the `obsidian` command both failed. */
export class ObsidianUnavailableError extends Error {
  readonly code = "OBSIDIAN_UNAVAILABLE";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ObsidianUnavailableError";
  }
}

/** Obsidian was reached but reported an error (eval error, unknown vault, unexpected output). */
export class ObsidianError extends Error {
  readonly code = "OBSIDIAN_ERROR";
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ObsidianError";
  }
}

/** `open(q, n)` was asked for a result that doesn't exist. */
export class IndexOutOfRangeError extends Error {
  readonly code = "INDEX_OUT_OF_RANGE";
  readonly index: number;
  readonly count: number;
  constructor(index: number, count: number) {
    super(
      count === 0
        ? `no results, can't open result ${index}`
        : `result ${index} out of range (${count} result${count === 1 ? "" : "s"}, 0-${count - 1})`,
    );
    this.name = "IndexOutOfRangeError";
    this.index = index;
    this.count = count;
  }
}
