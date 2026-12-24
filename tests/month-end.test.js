import { test } from "node:test";
import assert from "node:assert/strict";
import { occurrences } from "../server/outlook.js";
import { nextChargeOnOrAfter } from "../server/subscriptions.js";

test("a charge on the 31st returns to the 31st after a shorter month", () => {
  assert.deepEqual(occurrences("2027-01-31", "monthly", "2027-01-01", "2027-05-31"),
    ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
  assert.deepEqual(occurrences("2028-02-29", "yearly", "2028-01-01", "2032-12-31"),
    ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  assert.equal(nextChargeOnOrAfter({ next_charge_date: "2026-12-31", period: "monthly" }, "2027-03-01").date, "2027-03-31");
});
