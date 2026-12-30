import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateNightlyRates,
  calculateStayTotal,
  dateIntervalsOverlap,
  nightsInStay
} from "./booking-utils.js";

test("date intervals overlap only when they share a night", () => {
  assert.equal(dateIntervalsOverlap(
    { checkIn: "2027-03-10", checkOut: "2027-03-12" },
    { checkIn: "2027-03-11", checkOut: "2027-03-13" }
  ), true);
  assert.equal(dateIntervalsOverlap(
    { checkIn: "2027-03-10", checkOut: "2027-03-12" },
    { checkIn: "2027-03-12", checkOut: "2027-03-14" }
  ), false);
});

test("a stay includes each night before checkout, but not checkout night", () => {
  assert.deepEqual(nightsInStay("2027-03-10", "2027-03-13"), [
    "2027-03-10",
    "2027-03-11",
    "2027-03-12"
  ]);
});

test("nightly pricing applies weekend and seasonal rates", () => {
  assert.deepEqual(calculateNightlyRates(10000, "2027-03-05", "2027-03-06"), [
    { date: "2027-03-05", rate: 11500, label: "Standard rate + weekend" }
  ]);
  assert.deepEqual(calculateNightlyRates(10000, "2027-01-04", "2027-01-05"), [
    { date: "2027-01-04", rate: 12000, label: "Peak season" }
  ]);
  assert.deepEqual(calculateNightlyRates(10000, "2027-08-10", "2027-08-11"), [
    { date: "2027-08-10", rate: 9000, label: "Monsoon offer" }
  ]);
});

test("stay total sums nightly rates and multiplies by room count", () => {
  const rates = calculateNightlyRates(10000, "2027-03-05", "2027-03-07");
  assert.equal(calculateStayTotal(rates, 2), 46000);
});
