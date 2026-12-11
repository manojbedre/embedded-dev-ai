/** Normalise a C line for comparison: drop comments and whitespace differences. */
export function normalizeLine(line: string): string {
  return line.replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "").replace(/\s+/g, "").replace(/(\d)[uU]\b/g, "$1");
}

export interface DiffRow {
  kind: "same" | "missing" | "extra";
  text: string;
}

/** Line diff of the learner's code against the solution, ignoring comments, spacing and blank lines. */
export function diffLines(mine: string, solution: string): DiffRow[] {
  const a = mine.split("\n").filter((l) => normalizeLine(l));
  const b = solution.split("\n").filter((l) => normalizeLine(l));
  const na = a.map(normalizeLine);
  const nb = b.map(normalizeLine);
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      dp[i][j] = na[i] === nb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (na[i] === nb[j]) { rows.push({ kind: "same", text: b[j] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) rows.push({ kind: "extra", text: a[i++] });
    else rows.push({ kind: "missing", text: b[j++] });
  }
  while (i < a.length) rows.push({ kind: "extra", text: a[i++] });
  while (j < b.length) rows.push({ kind: "missing", text: b[j++] });
  return rows;
}
