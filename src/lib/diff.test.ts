import { expect, it } from "vitest";
import { diffLines } from "./diff";

it("ignores comments and spacing, and finds missing lines", () => {
  const mine = "int main(void) {\n  RCC->AHB1ENR |= (1<<1); // clock\n  while (1) { }\n}";
  const sol = "int main(void) {\n  RCC->AHB1ENR |= (1 << 1);\n  GPIOB->ODR |= 1;\n  while (1) { }\n}";
  const rows = diffLines(mine, sol);
  expect(rows.filter((r) => r.kind === "missing").map((r) => r.text.trim())).toEqual(["GPIOB->ODR |= 1;"]);
  expect(rows.filter((r) => r.kind === "extra")).toEqual([]);
});
