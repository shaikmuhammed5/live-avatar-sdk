export function shouldCommit(built, total, maxFailures) {
  return built > 0 && built >= total - maxFailures;
}
