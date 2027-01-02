// Project IT_SERVICES. Version 0.3.1.4. Change CHG-ITS-20261228-003. Date 28 Dec 2026.
// Purpose: the price lists written in wrangler.toml are what the live service will charge, so every normal pack there must equal the built-in price.
// The only extra pack allowed is the owner's test pack: 100 credits for 100 minor units (Rs 1 or US$1).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { DEFAULT_PACKS, DEFAULT_PACKS_USD } from "../functions/api/pay/credit-order.js";

const vars = Bun.TOML.parse(readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8")).vars;

describe("price lists in wrangler.toml", () => {
  test("the switch is on, so the two lists are the ones in force", () => {
    expect(vars.CREDIT_PACKS_ON).toBe("1");
  });
  for (const [name, built] of [["CREDIT_PACKS", DEFAULT_PACKS], ["CREDIT_PACKS_USD", DEFAULT_PACKS_USD]]) {
    test(`${name}: every normal pack at the built-in price, plus only the 100 credit test pack`, () => {
      expect(JSON.parse(vars[name])).toEqual({ 100: 100, ...built });
    });
  }
});
